import { describe, expect, it } from "vitest";
import { sessionToCpaAuth } from "../src/shared/sessionToCpa";

function jwt(payload: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

describe("sessionToCpaAuth", () => {
  it("converts ChatGPT web session JSON into CPA codex auth JSON", () => {
    const cpa = sessionToCpaAuth({
      user: { id: "user-1", email: "mark@example.com" },
      accessToken: jwt({
        exp: 1780473960,
        "https://api.openai.com/auth": {
          chatgpt_account_id: "account-1",
          chatgpt_plan_type: "plus",
          chatgpt_user_id: "user-1"
        }
      }),
      sessionToken: "session-token"
    });

    expect(cpa.type).toBe("codex");
    expect(cpa.email).toBe("mark@example.com");
    expect(cpa.account_id).toBe("account-1");
    expect(cpa.plan_type).toBe("plus");
    expect(cpa.access_token).toContain(".");
    expect(cpa.session_token).toBe("session-token");
    expect(cpa.id_token.split(".")).toHaveLength(3);
    expect(cpa.id_token_synthetic).toBe(true);
    expect(cpa.expired).toBe("2026-06-03T08:06:00.000Z");
  });
});
