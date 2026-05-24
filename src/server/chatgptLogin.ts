import type { EmailAccount } from "../shared/accountParser.js";
import {
  buildChromiumLaunchOptions,
  findSystemChromiumExecutable,
  isMissingPlaywrightBrowserError,
  isTransientNavigationError,
  loginChatGptWithBrowser,
  loginStepFromVisibleControls,
  type BrowserLoginOptions,
  type LoginStep,
  type VisibleLoginControl
} from "./chatgptBrowserLogin.js";
import { loginChatGptProtocol } from "./chatgptProtocolLogin.js";

export type LoginMode = "protocol-first" | "browser-only" | "protocol-only";

export interface LoginOptions extends BrowserLoginOptions {
  mode?: LoginMode;
}

export interface ChatGptLoginResult {
  session: Record<string, unknown>;
  via: "protocol" | "browser";
  protocolError?: string;
}

export async function loginChatGpt(account: EmailAccount, options: LoginOptions): Promise<ChatGptLoginResult> {
  const mode = options.mode ?? resolveLoginMode(process.env);

  if (mode === "browser-only") {
    const result = await loginChatGptWithBrowser(account, options);
    return { ...result, via: "browser" };
  }

  if (mode === "protocol-only") {
    const result = await loginChatGptProtocol(account, options);
    return { ...result, via: "protocol" };
  }

  try {
    const result = await loginChatGptProtocol(account, options);
    return { ...result, via: "protocol" };
  } catch (error) {
    const protocolError = error instanceof Error ? error.message : String(error);
    const result = await loginChatGptWithBrowser(account, options);
    return { ...result, via: "browser", protocolError };
  }
}

export function resolveLoginMode(env: NodeJS.ProcessEnv = process.env): LoginMode {
  const mode = String(env.CPA_REPAIR_LOGIN_MODE || "").trim().toLowerCase();
  if (mode === "browser-only" || mode === "protocol-only" || mode === "protocol-first") {
    return mode;
  }
  return "protocol-first";
}

export {
  buildChromiumLaunchOptions,
  findSystemChromiumExecutable,
  isMissingPlaywrightBrowserError,
  isTransientNavigationError,
  loginStepFromVisibleControls
};
export type { LoginStep, VisibleLoginControl };
