import { describe, expect, it, vi } from "vitest";

const protocolLogin = vi.fn();
const browserLogin = vi.fn();

vi.mock("../src/server/chatgptProtocolLogin", () => ({
  loginChatGptProtocol: protocolLogin
}));

vi.mock("../src/server/chatgptBrowserLogin", () => ({
  loginChatGptWithBrowser: browserLogin
}));

const { loginChatGpt, resolveLoginMode } = await import("../src/server/chatgptLogin");

describe("chatgptLogin mode selection", () => {
  it("falls back to browser when protocol-first fails", async () => {
    protocolLogin.mockReset().mockRejectedValueOnce(new Error("protocol failed"));
    browserLogin.mockReset().mockResolvedValueOnce({ session: { accessToken: "browser-token" } });

    const result = await loginChatGpt(
      {
        email: "alice@example.com",
        password: "pw",
        clientId: "cid",
        refreshToken: "rt",
        sourceLine: 1
      },
      { headless: true, mode: "protocol-first" }
    );

    expect(protocolLogin).toHaveBeenCalledTimes(1);
    expect(browserLogin).toHaveBeenCalledTimes(1);
    expect(result.session).toMatchObject({ accessToken: "browser-token" });
    expect(result.via).toBe("browser");
    expect(result.protocolError).toBe("protocol failed");
  });

  it("uses browser-only mode without calling protocol", async () => {
    protocolLogin.mockReset();
    browserLogin.mockReset().mockResolvedValueOnce({ session: { accessToken: "browser-token" } });

    const result = await loginChatGpt(
      {
        email: "alice@example.com",
        password: "pw",
        clientId: "cid",
        refreshToken: "rt",
        sourceLine: 1
      },
      { headless: true, mode: "browser-only" }
    );

    expect(protocolLogin).not.toHaveBeenCalled();
    expect(browserLogin).toHaveBeenCalledTimes(1);
    expect(result.via).toBe("browser");
  });

  it("resolves the configured login mode from the environment", () => {
    expect(resolveLoginMode({ CPA_REPAIR_LOGIN_MODE: "protocol-only" })).toBe("protocol-only");
    expect(resolveLoginMode({ CPA_REPAIR_LOGIN_MODE: "invalid" })).toBe("protocol-first");
    expect(resolveLoginMode({})).toBe("protocol-first");
  });
});
