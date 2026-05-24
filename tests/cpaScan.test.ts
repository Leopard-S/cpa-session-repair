import { describe, expect, it } from "vitest";
import { classifyCpaAuthEntries } from "../src/shared/cpaScan";

describe("classifyCpaAuthEntries", () => {
  it("selects enabled Outlook 401 auths and matches them to email accounts", () => {
    const result = classifyCpaAuthEntries({
      entries: [
        { name: "alice@outlook.com.cpa.json", auth_index: "auth-1", disabled: false, status: "error", status_message: "401 unauthorized" },
        { name: "bob@outlook.com.cpa.json", auth_index: "auth-2", disabled: false, status: "active", status_message: "" },
        { name: "carol@gmail.com.cpa.json", auth_index: "auth-3", disabled: false, status: "error", status_message: "401 unauthorized" },
        { name: "dave@outlook.com.cpa.json", auth_index: "auth-4", disabled: true, status: "error", status_message: "401 unauthorized" }
      ],
      authFiles: {
        "alice@outlook.com.cpa.json": { type: "codex", email: "alice@outlook.com", plan_type: "free", disabled: false },
        "bob@outlook.com.cpa.json": { type: "codex", email: "bob@outlook.com", plan_type: "plus", disabled: false },
        "carol@gmail.com.cpa.json": { type: "codex", email: "carol@gmail.com", plan_type: "plus", disabled: false },
        "dave@outlook.com.cpa.json": { type: "codex", email: "dave@outlook.com", plan_type: "plus", disabled: false }
      },
      emailAccounts: [
        {
          email: "alice@outlook.com",
          password: "pw",
          clientId: "cid",
          refreshToken: "rt",
          sourceLine: 1
        }
      ]
    });

    expect(result.targets).toHaveLength(1);
    expect(result.targets[0].email).toBe("alice@outlook.com");
    expect(result.targets[0].account?.email).toBe("alice@outlook.com");
    expect(result.ignored).toEqual([
      { name: "bob@outlook.com.cpa.json", reason: "not_401" },
      { name: "carol@gmail.com.cpa.json", reason: "not_outlook" },
      { name: "dave@outlook.com.cpa.json", reason: "disabled" }
    ]);
  });

  it("selects enabled Outlook accounts with 401 even when CPA plan metadata says free", () => {
    const result = classifyCpaAuthEntries({
      entries: [
        {
          name: "sample-alpha@outlook.cpa.2026-05-21_11-04-30.json",
          auth_index: "auth-alpha",
          disabled: false,
          status: "error",
          status_message: "401 Your authentication token has been invalidated. Please try signing in again."
        }
      ],
      authFiles: {
        "sample-alpha@outlook.cpa.2026-05-21_11-04-30.json": {
          type: "codex",
          email: "Sample.Alpha@outlook.com",
          plan_type: "free",
          chatgpt_plan_type: "free"
        }
      },
      emailAccounts: [
        {
          email: "sample.alpha@outlook.com",
          password: "pw",
          clientId: "cid",
          refreshToken: "rt",
          sourceLine: 1
        }
      ]
    });

    expect(result.targets).toHaveLength(1);
    expect(result.targets[0].email).toBe("Sample.Alpha@outlook.com");
    expect(result.targets[0].account?.email).toBe("sample.alpha@outlook.com");
    expect(result.ignored).toEqual([]);
  });

  it("keeps enabled Outlook 401 targets visible even when the matching email account is not imported", () => {
    const result = classifyCpaAuthEntries({
      entries: [
        {
          name: "sample-beta@outlook.cpa.2026-05-22_09-08-03.json",
          auth_index: "auth-beta",
          disabled: false,
          status: "error",
          status_message: "401 token_invalidated"
        }
      ],
      authFiles: {
        "sample-beta@outlook.cpa.2026-05-22_09-08-03.json": {
          type: "codex",
          email: "sample.beta@outlook.com",
          plan_type: "plus",
          disabled: false
        }
      },
      emailAccounts: []
    });

    expect(result.targets).toHaveLength(1);
    expect(result.targets[0].email).toBe("sample.beta@outlook.com");
    expect(result.targets[0].account).toBeUndefined();
    expect(result.ignored).toEqual([]);
  });
});
