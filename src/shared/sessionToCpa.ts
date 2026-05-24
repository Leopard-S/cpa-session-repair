export interface ChatGptSession {
  user?: {
    id?: string;
    email?: string;
  };
  accessToken?: string;
  idToken?: string;
  id_token?: string;
  refreshToken?: string;
  refresh_token?: string;
  sessionToken?: string;
  session_token?: string;
  expires?: string;
  account?: {
    id?: string;
    planType?: string;
  };
}

export interface CpaCodexAuth {
  [key: string]: unknown;
  type: "codex";
  account_id: string;
  chatgpt_account_id: string;
  email: string;
  name: string;
  plan_type: string;
  chatgpt_plan_type: string;
  id_token: string;
  id_token_synthetic?: boolean;
  access_token: string;
  refresh_token: string;
  session_token: string;
  last_refresh: string;
  expired: string;
}

type JsonObject = Record<string, unknown>;

export function sessionToCpaAuth(session: ChatGptSession): CpaCodexAuth {
  const accessToken = stringValue(session.accessToken);
  if (!accessToken) {
    throw new Error("ChatGPT session is missing accessToken");
  }

  const claims = decodeJwtPayload(accessToken);
  const authClaims = objectValue(claims["https://api.openai.com/auth"]);
  const profileClaims = objectValue(claims["https://api.openai.com/profile"]);

  const email =
    stringValue(session.user?.email) ||
    stringValue(profileClaims.email) ||
    stringValue(claims.email);
  if (!email) {
    throw new Error("ChatGPT session is missing email");
  }

  const accountId =
    stringValue(session.account?.id) ||
    stringValue(authClaims.chatgpt_account_id) ||
    stringValue(authClaims.account_id) ||
    "";
  const userId =
    stringValue(session.user?.id) ||
    stringValue(authClaims.chatgpt_user_id) ||
    stringValue(authClaims.user_id) ||
    stringValue(claims.sub);
  const planType =
    stringValue(session.account?.planType) ||
    stringValue(authClaims.chatgpt_plan_type) ||
    "unknown";
  const expired = expirationIso(session.expires, claims.exp);
  const idToken = stringValue(session.id_token) || stringValue(session.idToken);

  const resolvedIdToken =
    idToken ||
    syntheticIdToken({
      email,
      accountId,
      userId,
      planType,
      exp: numberValue(claims.exp)
    });

  return {
    type: "codex",
    account_id: accountId,
    chatgpt_account_id: accountId,
    email,
    name: email,
    plan_type: planType,
    chatgpt_plan_type: planType,
    id_token: resolvedIdToken,
    ...(idToken ? {} : { id_token_synthetic: true }),
    access_token: accessToken,
    refresh_token: stringValue(session.refresh_token) || stringValue(session.refreshToken),
    session_token: stringValue(session.session_token) || stringValue(session.sessionToken),
    last_refresh: "",
    expired
  };
}

export function decodeJwtPayload(token: string): JsonObject {
  const payload = token.split(".")[1];
  if (!payload) return {};
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

function syntheticIdToken(input: {
  email: string;
  accountId: string;
  userId: string;
  planType: string;
  exp: number;
}) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "none", typ: "JWT", cpa_synthetic: true };
  const payload = {
    iat: now,
    exp: input.exp || now + 7 * 24 * 60 * 60,
    email: input.email,
    "https://api.openai.com/auth": {
      chatgpt_account_id: input.accountId,
      chatgpt_plan_type: input.planType,
      chatgpt_user_id: input.userId,
      user_id: input.userId
    }
  };

  return [
    Buffer.from(JSON.stringify(header)).toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    "synthetic"
  ].join(".");
}

function expirationIso(expires: unknown, exp: unknown): string {
  const explicit = stringValue(expires);
  if (explicit) {
    const date = new Date(explicit);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  const seconds = numberValue(exp);
  if (seconds > 0) return new Date(seconds * 1000).toISOString();
  return "";
}

function objectValue(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
