import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createAuthService, readRuntimeAuthConfig } from "../src/server/auth";

describe("auth", () => {
  it("requires an admin password in runtime config", () => {
    expect(() => readRuntimeAuthConfig({} as NodeJS.ProcessEnv)).toThrow("CPA_REPAIR_ADMIN_PASSWORD is required");
  });

  it("protects routes with a session cookie and invalidates them on logout", async () => {
    const auth = createAuthService({
      adminPassword: "super-secret",
      cookieName: "cpa_repair_session",
      secureCookies: false,
      sessionTtlMs: 60 * 60 * 1000
    });

    const app = express();
    app.use(express.json());

    app.post("/api/auth/login", (req, res) => {
      const session = auth.login(String(req.body?.password ?? ""));
      if (!session) {
        res.status(401).json({ error: "invalid password" });
        return;
      }
      auth.attachSessionCookie(res, session.token);
      res.status(204).end();
    });

    app.get("/api/auth/session", (req, res) => {
      res.json(auth.getSessionStatus(req));
    });

    app.post("/api/auth/logout", (req, res) => {
      auth.logout(req);
      auth.clearSessionCookie(res);
      res.status(204).end();
    });

    app.use("/api", auth.requireSession());
    app.get("/api/protected", (_req, res) => {
      res.json({ ok: true });
    });

    const server = await listen(app);
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      const unauthorized = await fetch(`${baseUrl}/api/protected`);
      expect(unauthorized.status).toBe(401);

      const wrongPassword = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "wrong" })
      });
      expect(wrongPassword.status).toBe(401);

      const login = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "super-secret" })
      });
      expect(login.status).toBe(204);

      const cookie = login.headers.get("set-cookie");
      expect(cookie).toContain("cpa_repair_session=");

      const session = await fetch(`${baseUrl}/api/auth/session`, {
        headers: { cookie: String(cookie) }
      });
      expect(session.status).toBe(200);
      expect(await session.json()).toMatchObject({ authenticated: true });

      const authorized = await fetch(`${baseUrl}/api/protected`, {
        headers: { cookie: String(cookie) }
      });
      expect(authorized.status).toBe(200);
      expect(await authorized.json()).toMatchObject({ ok: true });

      const logout = await fetch(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: { cookie: String(cookie) }
      });
      expect(logout.status).toBe(204);

      const afterLogout = await fetch(`${baseUrl}/api/protected`, {
        headers: { cookie: String(cookie) }
      });
      expect(afterLogout.status).toBe(401);
    } finally {
      await close(server);
    }
  });
});

function listen(app: express.Express) {
  return new Promise<Server>((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function close(server: Server) {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
