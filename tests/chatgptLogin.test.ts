import { describe, expect, it } from "vitest";
import {
  buildChromiumLaunchOptions,
  findSystemChromiumExecutable,
  isMissingPlaywrightBrowserError,
  isTransientNavigationError,
  loginStepFromVisibleControls
} from "../src/server/chatgptLogin";

describe("chatgptLogin browser resolution", () => {
  it("recognizes the Playwright missing browser error", () => {
    expect(isMissingPlaywrightBrowserError(new Error("Executable doesn't exist at C:\\ms-playwright\\chrome.exe"))).toBe(true);
    expect(isMissingPlaywrightBrowserError(new Error("network timeout"))).toBe(false);
  });

  it("uses an explicit Chrome executable path before default locations", () => {
    const existing = new Set(["D:\\Browsers\\chrome.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]);

    expect(
      findSystemChromiumExecutable((path) => existing.has(path), {
        CPA_REPAIR_CHROME_PATH: "D:\\Browsers\\chrome.exe"
      })
    ).toBe("D:\\Browsers\\chrome.exe");
  });

  it("treats an email verification code input as the next login step", () => {
    expect(
      loginStepFromVisibleControls([
        { type: "text", name: "code", autocomplete: "one-time-code", inputmode: "numeric" }
      ])
    ).toBe("code");
  });

  it("recognizes transient navigation errors during login polling", () => {
    expect(isTransientNavigationError(new Error("Execution context was destroyed, most likely because of a navigation"))).toBe(true);
    expect(isTransientNavigationError(new Error("Login selector not found"))).toBe(false);
  });

  it("adds container-safe Chromium flags to the launch options", () => {
    expect(buildChromiumLaunchOptions(true)).toMatchObject({
      headless: true,
      args: expect.arrayContaining(["--no-sandbox", "--disable-dev-shm-usage"])
    });
  });
});
