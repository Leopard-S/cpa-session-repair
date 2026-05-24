import { randomBytes, timingSafeEqual } from "node:crypto";
import type express from "express";

export interface RuntimeAuthConfig {
  adminPassword: string;
  cookieName: string;
  secureCookies: boolean;
  sessionTtlMs: number;
}

interface AuthSessionRecord {
  expiresAt: number;
}

interface AuthStatus {
  authenticated: boolean;
  expiresAt?: string;
}

const DEFAULT_COOKIE_NAME = "cpa_repair_session";
const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function readRuntimeAuthConfig(env: NodeJS.ProcessEnv = process.env): RuntimeAuthConfig {
  const adminPassword = String(env.CPA_REPAIR_ADMIN_PASSWORD ?? "");
  if (!adminPassword) {
    throw new Error("CPA_REPAIR_ADMIN_PASSWORD is required");
  }

  return {
    adminPassword,
    cookieName: String(env.CPA_REPAIR_SESSION_COOKIE_NAME || DEFAULT_COOKIE_NAME),
    secureCookies: booleanEnv(env.CPA_REPAIR_COOKIE_SECURE, false),
    sessionTtlMs: ttlFromEnv(env.CPA_REPAIR_SESSION_TTL_HOURS)
  };
}

export function createAuthService(config: RuntimeAuthConfig, now: () => number = () => Date.now()) {
  return new AuthService(config, now);
}

class AuthService {
  private readonly sessions = new Map<string, AuthSessionRecord>();

  constructor(
    private readonly config: RuntimeAuthConfig,
    private readonly now: () => number
  ) {}

  login(password: string) {
    this.pruneExpiredSessions();
    if (!safeEquals(password, this.config.adminPassword)) {
      return null;
    }

    const token = randomBytes(32).toString("base64url");
    const expiresAt = this.now() + this.config.sessionTtlMs;
    this.sessions.set(token, { expiresAt });
    return { token, expiresAt };
  }

  logout(req: express.Request) {
    const token = this.readSessionToken(req);
    if (token) {
      this.sessions.delete(token);
    }
  }

  getSessionStatus(req: express.Request): AuthStatus {
    const session = this.getSession(req);
    if (!session) {
      return { authenticated: false };
    }
    return {
      authenticated: true,
      expiresAt: new Date(session.expiresAt).toISOString()
    };
  }

  requireSession(): express.RequestHandler {
    return (req, res, next) => {
      if (this.getSession(req)) {
        next();
        return;
      }
      res.status(401).json({ error: "authentication required" });
    };
  }

  attachSessionCookie(res: express.Response, token: string) {
    res.cookie(this.config.cookieName, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: this.config.secureCookies,
      maxAge: this.config.sessionTtlMs,
      path: "/"
    });
  }

  clearSessionCookie(res: express.Response) {
    res.clearCookie(this.config.cookieName, {
      httpOnly: true,
      sameSite: "strict",
      secure: this.config.secureCookies,
      path: "/"
    });
  }

  private getSession(req: express.Request) {
    this.pruneExpiredSessions();
    const token = this.readSessionToken(req);
    if (!token) {
      return null;
    }

    const session = this.sessions.get(token);
    if (!session) {
      return null;
    }

    if (session.expiresAt <= this.now()) {
      this.sessions.delete(token);
      return null;
    }

    return session;
  }

  private readSessionToken(req: express.Request) {
    return parseCookieHeader(req.headers.cookie)[this.config.cookieName] ?? "";
  }

  private pruneExpiredSessions() {
    const now = this.now();
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.sessions.delete(token);
      }
    }
  }
}

function parseCookieHeader(value: string | undefined) {
  const cookies: Record<string, string> = {};
  for (const entry of String(value || "").split(";")) {
    const separatorIndex = entry.indexOf("=");
    if (separatorIndex <= 0) continue;
    const key = entry.slice(0, separatorIndex).trim();
    const cookieValue = entry.slice(separatorIndex + 1).trim();
    if (key) {
      cookies[key] = cookieValue;
    }
  }
  return cookies;
}

function safeEquals(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return timingSafeEqual(leftBuffer, rightBuffer);
}

function booleanEnv(value: string | undefined, fallback: boolean) {
  if (typeof value !== "string") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function ttlFromEnv(value: string | undefined) {
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours <= 0) {
    return DEFAULT_SESSION_TTL_MS;
  }
  return Math.min(hours, 24 * 7) * 60 * 60 * 1000;
}
