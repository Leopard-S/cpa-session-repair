import type { EmailAccount } from "../shared/accountParser.js";

export interface ProtocolLoginOptions {
  timeoutMs?: number;
}

export interface ProtocolLoginResult {
  session: Record<string, unknown>;
}

export async function loginChatGptProtocol(_account: EmailAccount, _options: ProtocolLoginOptions): Promise<ProtocolLoginResult> {
  throw new Error("Protocol login is not implemented in this build");
}
