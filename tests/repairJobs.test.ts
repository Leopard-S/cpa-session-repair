import { describe, expect, it, vi } from "vitest";
import type { EmailAccount } from "../src/shared/accountParser";

function jwt(payload: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

const mockState = vi.hoisted(() => ({
  deleted: [] as string[],
  uploads: [] as string[],
  mailChecks: [] as string[],
  loginCalls: [] as string[],
  entries: [
    { name: "sample-alpha@outlook.cpa.json", auth_index: "auth-alpha", disabled: false, status: "active", email: "Sample.Alpha@outlook.com" },
    { name: "sample-beta@outlook.cpa.json", auth_index: "auth-beta", disabled: false, status: "active", email: "Sample.Beta@outlook.com" },
    { name: "sample-gamma@outlook.cpa.json", auth_index: "auth-gamma", disabled: false, status: "active", email: "Sample.Gamma@outlook.com" }
  ]
}));

vi.mock("../src/server/cpaClient", () => ({
  CpaClient: class {
    async listAuthFiles() {
      return mockState.entries.map((entry) => ({ ...entry }));
    }

    async downloadAuthFile(name: string) {
      const entry = mockState.entries.find((item) => item.name === name);
      return entry ? { type: "codex", email: entry.email, plan_type: "plus", disabled: false } : null;
    }

    async probeAuth() {
      return {
        status_code: 401,
        header: {},
        body: JSON.stringify({ error: { code: "token_invalidated" }, status: 401 })
      };
    }

    async deleteAuthFile(name: string) {
      mockState.deleted.push(name);
    }

    async uploadAuthFile(name: string) {
      mockState.uploads.push(name);
    }
  },
  is401ProbeResponse: (result: { status_code: number }) => result.status_code === 401
}));

vi.mock("../src/server/outlook", () => ({
  checkAccessDeactivated: vi.fn(async (account: EmailAccount) => {
    mockState.mailChecks.push(account.email);
    return /sample\.gamma/i.test(account.email)
      ? { found: true, matches: ["OpenAI - Access Deactivated"] }
      : { found: false, matches: [] };
  })
}));

vi.mock("../src/server/chatgptLogin", () => ({
  loginChatGpt: vi.fn(async (account: EmailAccount) => {
    mockState.loginCalls.push(account.email);
    if (/sample\.alpha/i.test(account.email)) {
      return {
        session: {
          user: { id: "user-alpha", email: account.email },
          accessToken: jwt({
            exp: 1780473960,
            "https://api.openai.com/auth": {
              chatgpt_account_id: "account-alpha",
              chatgpt_plan_type: "plus",
              chatgpt_user_id: "user-alpha"
            }
          }),
          sessionToken: "session-alpha"
        },
        via: "browser" as const,
        protocolError: "Protocol login is not implemented in this build"
      };
    }
    throw new Error("login failed");
  })
}));

const { RepairJobManager } = await import("../src/server/repairJobs");

describe("RepairJobManager", () => {
  it("checks every mailbox, deletes deactivated CPA files, and keeps login route details", async () => {
    mockState.deleted = [];
    mockState.uploads = [];
    mockState.mailChecks = [];
    mockState.loginCalls = [];

    const manager = new RepairJobManager();
    const job = manager.create({
      cpaBaseUrl: "http://cpa.local",
      managementKey: "key",
      accountText: [
        "Sample.Alpha@outlook.com----pw----cid----rt",
        "Sample.Beta@outlook.com----pw----cid----rt",
        "Sample.Gamma@outlook.com----pw----cid----rt"
      ].join("\n"),
      tokenOrder: "client_id_refresh_token",
      concurrency: 2,
      headless: true,
      probeUrl: "https://chatgpt.com/backend-api/wham/usage"
    });

    await waitForJobToFinish(manager, job.id);

    expect(mockState.mailChecks).toEqual([
      "Sample.Alpha@outlook.com",
      "Sample.Beta@outlook.com",
      "Sample.Gamma@outlook.com"
    ]);
    expect(mockState.deleted).toEqual(["sample-gamma@outlook.cpa.json"]);
    expect(mockState.loginCalls).toEqual(["Sample.Alpha@outlook.com", "Sample.Beta@outlook.com"]);
    expect(mockState.uploads).toEqual(["sample-alpha@outlook.cpa.json"]);
    expect(manager.get(job.id)?.state).toBe("completed");
    expect(manager.get(job.id)?.summary).toMatchObject({ total: 3, success: 1, skipped: 1, failed: 1 });
    expect(manager.get(job.id)?.steps[0].message).toBe(
      "Refreshed sample-alpha@outlook.cpa.json via browser (protocol fallback: Protocol login is not implemented in this build)"
    );
    expect(manager.get(job.id)?.steps[1].message).toBe("Outlook clear; ChatGPT login failed: login failed");
    expect(manager.get(job.id)?.steps[2].message).toBe(
      "Outlook contains Access Deactivated; deleted sample-gamma@outlook.cpa.json"
    );
  });
});

async function waitForJobToFinish(manager: InstanceType<typeof RepairJobManager>, id: string) {
  const started = Date.now();
  while (Date.now() - started < 3000) {
    const state = manager.get(id)?.state;
    if (state === "completed" || state === "failed") return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("job did not finish");
}
