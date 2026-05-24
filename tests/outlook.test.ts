import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAccessDeactivated, extractAccessDeactivatedSubjectsFromImapFetch, extractVerificationCodeFromText } from "../src/server/outlook";

describe("Outlook message parsing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("extracts the standalone ChatGPT login code from raw quoted-printable mail", () => {
    const raw = [
      "Subject: Your temporary ChatGPT login code",
      "X-IncomingTopHeaderMarker: OriginalChecksum:7A830CB4E6E5CE6CB622A8962A123456C084D1B8B0AFD5468CC61BCBCE7AEBC1",
      "",
      "<html><body>",
      "<div style=\"color:#333333\">",
      "<p>Your temporary ChatGPT login code</p>",
      "<span style=\"font-family: Lucida Console, Arial, sans-serif;\">",
      "654321",
      "</span>",
      "</div>",
      "</body></html>"
    ].join("\r\n");

    expect(extractVerificationCodeFromText(raw)).toBe("654321");
  });

  it("detects Access Deactivated beyond the first Graph message page", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("oauth")) {
        return jsonResponse({ access_token: "graph-token" });
      }
      if (url.includes("page=2")) {
        return jsonResponse({
          value: [{ subject: "OpenAI - Access Deactivated [C-test]", bodyPreview: "This means your account can no longer be used.", receivedDateTime: "2026-05-21T00:00:00Z" }]
        });
      }
      if (url.includes("/me/messages")) {
        return jsonResponse({
          value: [{ subject: "Your temporary ChatGPT verification code", bodyPreview: "123456", receivedDateTime: "2026-05-22T00:00:00Z" }],
          "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/messages?page=2"
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkAccessDeactivated({
      email: "zahara@example.com",
      password: "pw",
      clientId: "cid",
      refreshToken: "rt",
      sourceLine: 1
    });

    expect(result).toEqual({
      found: true,
      matches: ["OpenAI - Access Deactivated [C-test]"]
    });
  });

  it("detects Access Deactivated from a single-message IMAP fetch response", () => {
    const response = [
      "* 1 FETCH (BODY[] {240}",
      "Date: Sat, 23 May 2026 18:34:32 +0000 (UTC)",
      "From: OpenAI <trustandsafety@tm.openai.com>",
      "Subject: OpenAI - Access =?UTF-8?Q?Deactivated=0A=0A=5BC-yXxaQ7vQprbM=5D?=",
      "",
      "<html><body>Your account can no longer be used.</body></html>",
      " UID 1)",
      "A4 OK FETCH completed."
    ].join("\r\n");

    expect(extractAccessDeactivatedSubjectsFromImapFetch(response)).toEqual([
      "OpenAI - Access Deactivated\n\n[C-yXxaQ7vQprbM]"
    ]);
  });
});

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
}
