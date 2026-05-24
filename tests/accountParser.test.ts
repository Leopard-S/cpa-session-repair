import { describe, expect, it } from "vitest";
import { parseEmailAccounts } from "../src/shared/accountParser";

describe("parseEmailAccounts", () => {
  it("parses email password client id refresh token lines", () => {
    const parsed = parseEmailAccounts("alice@example.com----p@ss----client-1----refresh-1");

    expect(parsed.accounts).toEqual([
      {
        email: "alice@example.com",
        password: "p@ss",
        clientId: "client-1",
        refreshToken: "refresh-1",
        sourceLine: 1
      }
    ]);
    expect(parsed.errors).toEqual([]);
  });

  it("supports outlookEmail reverse client/token order", () => {
    const parsed = parseEmailAccounts(
      "bob@example.com----secret----refresh-token----client-id",
      { tokenOrder: "refresh_token_client_id" }
    );

    expect(parsed.accounts[0].clientId).toBe("client-id");
    expect(parsed.accounts[0].refreshToken).toBe("refresh-token");
  });

  it("reports invalid lines without dropping valid accounts", () => {
    const parsed = parseEmailAccounts([
      "bad-line",
      "carol@example.com----pw----cid----rt"
    ].join("\n"));

    expect(parsed.accounts).toHaveLength(1);
    expect(parsed.errors).toEqual([
      {
        line: 1,
        message: "Expected 邮箱----密码----client_id----refresh_token"
      }
    ]);
  });
});
