import { chromium, type Browser, type BrowserContext, type LaunchOptions, type Page } from "playwright";
import { existsSync } from "node:fs";
import type { EmailAccount } from "../shared/accountParser.js";
import { findLatestVerificationCode } from "./outlook.js";

export interface BrowserLoginOptions {
  headless: boolean;
  timeoutMs?: number;
}

export interface BrowserLoginResult {
  session: Record<string, unknown>;
}

export type LoginStep = "email" | "password" | "code" | "unknown";

export interface VisibleLoginControl {
  type?: string | null;
  name?: string | null;
  autocomplete?: string | null;
  inputmode?: string | null;
}

export async function loginChatGptWithBrowser(account: EmailAccount, options: BrowserLoginOptions): Promise<BrowserLoginResult> {
  const browser = await launchChatGptBrowser(options.headless);
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("https://chatgpt.com/auth/login", {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs ?? 90_000
    });
    await page.waitForTimeout(2_500);

    await fillFirstVerified(page, ["input[type='email']", "input[name='email']", "input[name='username']"], account.email);
    await clickSubmit(page);
    await completeLoginFlow(page, context, account, options.timeoutMs ?? 180_000);
    await waitForChatGptReady(page, context, options.timeoutMs ?? 120_000);
    return { session: await readSession(page, context) };
  } finally {
    await closeQuietly(browser);
  }
}

export function buildChromiumLaunchOptions(headless: boolean, executablePath = ""): LaunchOptions {
  return {
    headless,
    ...(executablePath ? { executablePath } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  };
}

async function completeLoginFlow(page: Page, context: BrowserContext, account: EmailAccount, timeout: number) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const session = await tryReadSession(page, context);
    if (session?.accessToken || session?.access_token) return;

    const step = await currentLoginStep(page);
    if (step === "password") {
      await runAcrossNavigation(async () => {
        await fillFirstVerified(page, ["input[type='password']", "input[name='password']"], account.password);
        await clickSubmit(page);
      });
      await page.waitForTimeout(1_500);
      continue;
    }
    if (step === "code") {
      await runAcrossNavigation(() => submitEmailCode(page, account));
      await page.waitForTimeout(2_500);
      continue;
    }
    if (step === "email") {
      await runAcrossNavigation(async () => {
        await fillFirstVerified(page, ["input[type='email']", "input[name='email']", "input[name='username']"], account.email);
        await clickSubmit(page);
      });
      await page.waitForTimeout(2_500);
      continue;
    }
    await page.waitForTimeout(1_000);
  }
}

async function currentLoginStep(page: Page): Promise<LoginStep> {
  try {
    const controls = await page.evaluate(() =>
      Array.from(document.querySelectorAll("input"))
        .filter((element) => !element.disabled && !!(element.offsetWidth || element.offsetHeight || element.getClientRects().length))
        .map((element) => ({
          type: element.getAttribute("type"),
          name: element.getAttribute("name"),
          autocomplete: element.getAttribute("autocomplete"),
          inputmode: element.getAttribute("inputmode")
        }))
    );
    return loginStepFromVisibleControls(controls);
  } catch (error) {
    if (isTransientNavigationError(error)) return "unknown";
    throw error;
  }
}

export function loginStepFromVisibleControls(controls: VisibleLoginControl[]): LoginStep {
  if (controls.some((input) => /one-time-code/i.test(input.autocomplete ?? "") || input.name === "code" || input.name === "otp" || input.inputmode === "numeric")) {
    return "code";
  }
  if (controls.some((input) => input.type === "password" || input.name === "password")) {
    return "password";
  }
  if (controls.some((input) => input.type === "email" || input.name === "email" || input.name === "username")) {
    return "email";
  }
  return "unknown";
}

export function isTransientNavigationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /execution context was destroyed|most likely because of a navigation|navigation|target closed/i.test(message);
}

async function runAcrossNavigation(action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    if (!isTransientNavigationError(error)) throw error;
  }
}

async function launchChatGptBrowser(headless: boolean): Promise<Browser> {
  try {
    return await chromium.launch(buildChromiumLaunchOptions(headless));
  } catch (error) {
    if (!isMissingPlaywrightBrowserError(error)) throw error;
    const executablePath = findSystemChromiumExecutable();
    if (!executablePath) throw error;
    return chromium.launch(buildChromiumLaunchOptions(headless, executablePath));
  }
}

export function isMissingPlaywrightBrowserError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /executable doesn't exist/i.test(message) || /please run .*playwright install/i.test(message);
}

export function findSystemChromiumExecutable(
  exists: (path: string) => boolean = existsSync,
  env: NodeJS.ProcessEnv = process.env
): string {
  const candidates = [
    env.CPA_REPAIR_CHROME_PATH,
    env.PLAYWRIGHT_CHROME_EXECUTABLE,
    env.CHROME_PATH,
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ].filter((path): path is string => typeof path === "string" && path.trim().length > 0);

  return candidates.find((path) => exists(path)) ?? "";
}

async function fillFirstVerified(page: Page, selectors: string[], value: string, timeout = 45_000) {
  const locator = await waitForAny(page, selectors, timeout);
  await locator.click();
  await locator.fill(value);
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await locator.inputValue().catch(() => "")) === value) return;
    await locator.fill(value).catch(() => undefined);
    await page.waitForTimeout(250);
  }
  throw new Error(`Login input did not retain value for selectors: ${selectors.join(", ")}`);
}

async function clickFirst(page: Page, selectors: string[], timeout = 45_000) {
  const locator = await waitForAny(page, selectors, timeout);
  await locator.click();
}

async function clickSubmit(page: Page, timeout = 45_000) {
  await clickFirst(page, [
    "button[type='submit']",
    "button:has-text('Continue')",
    "button:has-text('Next')",
    "button:has-text('Verify')",
    "button:has-text('Log in')",
    "button:has-text('Sign in')",
    "button:has-text('缁х画')",
    "button:has-text('楠岃瘉')",
    "button:has-text('鐧诲綍')"
  ], timeout);
}

async function waitForAny(page: Page, selectors: string[], timeout: number) {
  const deadline = Date.now() + timeout;
  let lastError: unknown;
  while (Date.now() < deadline) {
    for (const selector of selectors) {
      const locator = page.locator(selector).first();
      try {
        if ((await locator.count()) > 0 && (await locator.isVisible({ timeout: 500 })) && (await locator.isEnabled({ timeout: 500 }))) {
          return locator;
        }
      } catch (error) {
        lastError = error;
      }
    }
    await page.waitForTimeout(500);
  }
  throw new Error(`Login selector not found: ${selectors.join(", ")} (${String(lastError ?? "timeout")})`);
}

async function submitEmailCode(page: Page, account: EmailAccount) {
  const codeSelectors = [
    "input[autocomplete='one-time-code']",
    "input[inputmode='numeric']",
    "input[name='code']",
    "input[name='otp']"
  ];
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const result = await findLatestVerificationCode(account);
    if (result?.code) {
      await fillFirstVerified(page, codeSelectors, result.code, 5_000);
      await clickSubmit(page, 10_000);
      return;
    }
    await page.waitForTimeout(5_000);
  }
  throw new Error("Email verification code was required but not found in Outlook");
}

async function waitForChatGptReady(page: Page, context: BrowserContext, timeout: number) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const url = page.url();
    if (/chatgpt\.com/.test(url) && !/auth\/login/.test(url)) {
      const session = await tryReadSession(page, context);
      if (session?.accessToken || session?.access_token) return;
    }
    await page.waitForTimeout(1_000);
  }
  throw new Error("ChatGPT login did not produce an access token before timeout");
}

async function readSession(page: Page, context: BrowserContext) {
  const session = await tryReadSession(page, context);
  if (!session) throw new Error("Unable to read ChatGPT session");
  return session;
}

async function tryReadSession(page: Page, context: BrowserContext) {
  try {
    const session = (await page.evaluate(async () => {
      const response = await fetch("/api/auth/session", { credentials: "include" });
      if (!response.ok) return null;
      return response.json();
    })) as Record<string, unknown> | null;
    if (!session) return null;
    const cookies = await context.cookies();
    const sessionCookie = cookies.find((cookie) => /session-token/i.test(cookie.name));
    if (sessionCookie && typeof session.sessionToken !== "string") {
      session.sessionToken = sessionCookie.value;
    }
    return session;
  } catch {
    return null;
  }
}

async function closeQuietly(browser: Browser) {
  try {
    await browser.close();
  } catch {
    // Browser cleanup failure should not mask the login result.
  }
}
