import type { EmailAccount } from "../shared/accountParser.js";
import tls from "node:tls";

export interface AccessDeactivatedCheck {
  found: boolean;
  matches: string[];
}

export interface VerificationCodeResult {
  code: string;
  subject: string;
}

type MailMessage = { subject?: string; bodyPreview?: string; receivedDateTime?: string };

const tokenUrls = [
  "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  "https://login.microsoftonline.com/consumers/oauth2/v2.0/token",
  "https://login.live.com/oauth20_token.srf"
];

export async function getOutlookAccessToken(account: Pick<EmailAccount, "clientId" | "refreshToken">): Promise<string> {
  let lastError: unknown;
  for (const tokenUrl of tokenUrls) {
    try {
      const body = new URLSearchParams({
        client_id: account.clientId,
        grant_type: "refresh_token",
        refresh_token: account.refreshToken,
        scope: "https://graph.microsoft.com/Mail.Read offline_access"
      });
      const response = await fetch(tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body
      });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (response.ok && typeof data.access_token === "string") return data.access_token;

      const fallback = new URLSearchParams({
        client_id: account.clientId,
        grant_type: "refresh_token",
        refresh_token: account.refreshToken
      });
      const fallbackResponse = await fetch(tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: fallback
      });
      const fallbackData = (await fallbackResponse.json().catch(() => ({}))) as Record<string, unknown>;
      if (fallbackResponse.ok && typeof fallbackData.access_token === "string") return fallbackData.access_token;
      lastError = fallbackData.error_description || fallbackData.error || fallbackResponse.statusText;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Failed to get Outlook access token: ${String(lastError)}`);
}

export async function checkAccessDeactivated(account: EmailAccount): Promise<AccessDeactivatedCheck> {
  const graphMatches = await findAccessDeactivatedWithGraph(account).catch(() => []);
  const matches = graphMatches.length > 0 ? graphMatches : await findAccessDeactivatedWithImap(account).catch(() => []);
  return { found: matches.length > 0, matches };
}

export async function findLatestVerificationCode(account: EmailAccount): Promise<VerificationCodeResult | null> {
  const messages = await readRecentMessages(account, 40);
  for (const message of messages) {
    const text = `${message.subject}\n${message.bodyPreview}`;
    if (!/(openai|chatgpt|verify|verification|code|login)/i.test(text)) continue;
    const code = extractVerificationCodeFromText(text);
    if (code) return { code, subject: message.subject || "(no subject)" };
  }
  return null;
}

async function readRecentMessages(account: EmailAccount, top = 25) {
  const graphMessages = await readRecentMessagesWithGraph(account, top).catch(() => []);
  if (graphMessages.length > 0) return graphMessages;
  return readRecentMessagesWithImap(account, top);
}

async function readRecentMessagesWithGraph(account: EmailAccount, top = 25) {
  const token = await getOutlookAccessToken(account);
  const folders = ["inbox", "junkemail"];
  const all: MailMessage[] = [];
  for (const folder of folders) {
    const url = new URL(`https://graph.microsoft.com/v1.0/me/mailFolders/${folder}/messages`);
    url.searchParams.set("$top", String(top));
    url.searchParams.set("$select", "subject,bodyPreview,receivedDateTime");
    url.searchParams.set("$orderby", "receivedDateTime desc");
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!response.ok) continue;
    const data = (await response.json()) as { value?: MailMessage[] };
    if (Array.isArray(data.value)) all.push(...data.value);
  }
  return all.sort((a, b) => String(b.receivedDateTime).localeCompare(String(a.receivedDateTime)));
}

async function findAccessDeactivatedWithGraph(account: EmailAccount) {
  const token = await getOutlookAccessToken(account);
  const initialUrl = new URL("https://graph.microsoft.com/v1.0/me/messages");
  initialUrl.searchParams.set("$top", "50");
  initialUrl.searchParams.set("$select", "subject,bodyPreview,receivedDateTime");
  initialUrl.searchParams.set("$orderby", "receivedDateTime desc");

  let url = initialUrl.toString();
  const seen = new Set<string>();
  const matches: string[] = [];

  while (url && !seen.has(url)) {
    seen.add(url);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!response.ok) break;
    const data = (await response.json()) as { value?: MailMessage[]; "@odata.nextLink"?: string };
    for (const message of data.value ?? []) {
      if (isAccessDeactivatedMessage(message)) {
        matches.push(message.subject || "(no subject)");
      }
    }
    if (matches.length > 0) break;
    url = typeof data["@odata.nextLink"] === "string" ? data["@odata.nextLink"] : "";
  }

  return matches;
}

async function getImapAccessToken(account: Pick<EmailAccount, "clientId" | "refreshToken">): Promise<string> {
  const attempts = [
    {
      url: "https://login.microsoftonline.com/consumers/oauth2/v2.0/token",
      scope: "https://outlook.office.com/IMAP.AccessAsUser.All offline_access"
    },
    {
      url: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
      scope: "https://outlook.office.com/IMAP.AccessAsUser.All offline_access"
    },
    {
      url: "https://login.live.com/oauth20_token.srf",
      scope: ""
    }
  ];
  let lastError: unknown;
  for (const attempt of attempts) {
    const body = new URLSearchParams({
      client_id: account.clientId,
      grant_type: "refresh_token",
      refresh_token: account.refreshToken
    });
    if (attempt.scope) body.set("scope", attempt.scope);
    const response = await fetch(attempt.url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (response.ok && typeof data.access_token === "string") return data.access_token;
    lastError = data.error_description || data.error || response.statusText;
  }
  throw new Error(`Failed to get Outlook IMAP access token: ${String(lastError)}`);
}

async function readRecentMessagesWithImap(account: EmailAccount, top = 25) {
  const token = await getImapAccessToken(account);
  const client = await ImapClient.connect("outlook.office365.com", 993);
  try {
    await client.authenticate(account.email, token);
    const targetFolders = ["INBOX", "Junk", "Junk Email"];

    const messages: Array<{ subject?: string; bodyPreview?: string; receivedDateTime?: string }> = [];
    for (const folder of [...new Set(targetFolders)]) {
      const selected = await client.select(folder);
      if (!selected) continue;
      const uids = await client.searchAll();
      const recent = uids.slice(-top);
      if (recent.length === 0) continue;
      const rawMessages = await client.fetchRaw(recent);
      messages.push(...rawMessages.map(parseRawEmail));
    }
    return messages
      .filter((message) => message.subject || message.bodyPreview)
      .sort((a, b) => String(b.receivedDateTime).localeCompare(String(a.receivedDateTime)))
      .slice(0, top);
  } finally {
    await client.close();
  }
}

async function findAccessDeactivatedWithImap(account: EmailAccount) {
  const token = await getImapAccessToken(account);
  const client = await ImapClient.connect("outlook.office365.com", 993);
  try {
    await client.authenticate(account.email, token);
    const folders = await client.listFolders().catch(() => []);
    const targetFolders = unique(["INBOX", "Junk", "Junk Email", ...folders]);
    const matches: string[] = [];

    for (const folder of targetFolders) {
      const selected = await client.select(folder);
      if (!selected) continue;
      const uids = (await client.searchAll()).reverse();
      if (uids.length === 0) continue;
      for (const uidChunk of chunks(uids, 25)) {
        matches.push(...extractAccessDeactivatedSubjectsFromImapFetch(await client.fetchRawResponse(uidChunk)));
        if (matches.length > 0) break;
      }
      if (matches.length > 0) break;
    }

    return matches;
  } finally {
    await client.close();
  }
}

class ImapClient {
  private tag = 0;
  private buffer = "";
  private cursor = 0;

  private constructor(private readonly socket: tls.TLSSocket) {
    this.socket.setEncoding("utf8");
    this.socket.on("data", (chunk) => {
      this.buffer += chunk;
    });
  }

  static async connect(host: string, port: number) {
    const socket = tls.connect(port, host, { servername: host });
    const client = new ImapClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("secureConnect", resolve);
      socket.once("error", reject);
    });
    await client.waitForGreeting();
    return client;
  }

  async authenticate(email: string, accessToken: string) {
    const xoauth = Buffer.from(`user=${email}\x01auth=Bearer ${accessToken}\x01\x01`).toString("base64");
    const tag = `A${++this.tag}`;
    this.socket.write(`${tag} AUTHENTICATE XOAUTH2\r\n`);
    await this.waitFor((chunk) => /(^|\r?\n)\+ ?/m.test(chunk), 30_000, "AUTHENTICATE XOAUTH2 continuation");
    this.socket.write(`${xoauth}\r\n`);
    const response = await this.waitFor((chunk) => new RegExp(`(^|\\r?\\n)${tag} (OK|NO|BAD)`, "i").test(chunk), 45_000, "AUTHENTICATE XOAUTH2 completion");
    if (!new RegExp(`(^|\\r?\\n)${tag} OK`, "i").test(response)) {
      throw new Error(`IMAP authentication failed: ${response.slice(-500)}`);
    }
  }

  async listFolders() {
    const response = await this.command('LIST "" "*"');
    return response
      .split(/\r?\n/)
      .map(parseImapListFolder)
      .filter(Boolean);
  }

  async select(folder: string) {
    const response = await this.command(`EXAMINE "${folder.replace(/"/g, '\\"')}"`, true);
    return /\bOK\b/i.test(response);
  }

  async searchAll() {
    const response = await this.command("UID SEARCH ALL");
    return parseSearchResponse(response);
  }

  async fetchRaw(uids: string[]) {
    if (uids.length === 0) return [];
    return splitImapFetchMessages(await this.fetchRawResponse(uids));
  }

  async fetchRawResponse(uids: string[]) {
    if (uids.length === 0) return "";
    return this.command(`UID FETCH ${uids.join(",")} (BODY.PEEK[])`);
  }

  async close() {
    try {
      await this.command("LOGOUT", true);
    } catch {
      // Ignore logout errors during cleanup.
    }
    this.socket.end();
  }

  private waitForGreeting() {
    return this.waitFor((chunk) => /^\* OK/m.test(chunk), 30_000);
  }

  private async command(command: string, allowFailure = false) {
    const tag = `A${++this.tag}`;
    this.socket.write(`${tag} ${command}\r\n`);
    const response = await this.waitFor((chunk) => new RegExp(`(^|\\r?\\n)${tag} (OK|NO|BAD)`, "i").test(chunk), 45_000, command);
    if (!allowFailure && !new RegExp(`(^|\\r?\\n)${tag} OK`, "i").test(response)) {
      throw new Error(`IMAP command failed: ${command} - ${response.slice(-500)}`);
    }
    return response;
  }

  private waitFor(done: (chunk: string) => boolean, timeout: number, label = "response") {
    return new Promise<string>((resolve, reject) => {
      const start = this.cursor;
      const timer = windowlessTimeout(() => {
        cleanup();
        reject(new Error(`IMAP response timeout while waiting for ${label}`));
      }, timeout);
      const check = () => {
        const chunk = this.buffer.slice(start);
        if (!done(chunk)) return;
        cleanup();
        this.cursor = this.buffer.length;
        resolve(chunk);
      };
      const cleanup = () => {
        clearTimeout(timer);
        this.socket.off("data", check);
        this.socket.off("error", onError);
      };
      const onError = (error: Error) => {
        cleanup();
        reject(error);
      };
      this.socket.on("data", check);
      this.socket.on("error", onError);
      check();
    });
  }
}

function parseSearchResponse(response: string) {
  return (response.match(/\* SEARCH ([\d\s]+)/)?.[1] ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function extractAccessDeactivatedSubjectsFromImapFetch(response: string): string[] {
  return splitImapFetchMessages(response)
    .map(parseRawEmail)
    .filter(isAccessDeactivatedMessage)
    .map((message) => message.subject || "(no subject)");
}

function splitImapFetchMessages(response: string): string[] {
  return `\n${response}`
    .split(/\r?\n\* \d+ FETCH /)
    .map((part) => part.trim())
    .filter((part) => /^(\(|BODY|\d|\{)/i.test(part) && /BODY\[\]/i.test(part))
    .map((part) =>
      part
        .replace(/\r?\n UID \d+\)\r?\n[A-Z]\d+ OK[\s\S]*$/i, "")
        .replace(/\)\r?\n[A-Z]\d+ OK[\s\S]*$/i, "")
    );
}

function parseImapListFolder(line: string): string {
  if (!/^\* LIST\b/i.test(line)) return "";
  const match = line.match(/^\* LIST \([^)]*\) (?:"[^"]*"|NIL) (?:"((?:[^"\\]|\\.)*)"|(.+?))\s*$/i);
  return (match?.[1] ?? match?.[2] ?? "").replace(/\\"/g, '"').trim();
}

function windowlessTimeout(callback: () => void, timeout: number) {
  return setTimeout(callback, timeout);
}

function parseRawEmail(raw: string) {
  const text = decodeMessageText(raw);
  return {
    subject: decodeMimeHeader(readHeader(raw, "Subject")),
    bodyPreview: text,
    receivedDateTime: parseEmailDate(readHeader(raw, "Date"))
  };
}

function isAccessDeactivatedMessage(message: MailMessage) {
  return /access\s+deactivated/i.test(`${message.subject ?? ""}\n${message.bodyPreview ?? ""}`);
}

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function chunks<T>(values: T[], size: number) {
  const out: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    out.push(values.slice(index, index + size));
  }
  return out;
}

function readHeader(raw: string, header: string) {
  const match = raw.match(new RegExp(`^${header}:([\\s\\S]*?)(?:\\r?\\n(?![\\t ])|$)`, "im"));
  return match ? match[1].replace(/\r?\n[\t ]+/g, " ").trim() : "";
}

function parseEmailDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export function extractVerificationCodeFromText(raw: string): string {
  const decodedRaw = decodeQuotedPrintable(raw);
  const htmlStart = decodedRaw.search(/<html|<body/i);
  const headerBreak = decodedRaw.search(/\r?\n\r?\n/);
  const messageBody = htmlStart >= 0 ? decodedRaw.slice(htmlStart) : headerBreak >= 0 ? decodedRaw.slice(headerBreak) : decodedRaw;
  const body = decodeMessageText(messageBody);
  const codeNearLabel = body.match(/(?:verification|login|temporary|code|验证码|登录代码)[\s\S]{0,5000}?(?<!\d)(\d{6})(?!\d)/i);
  if (codeNearLabel) return codeNearLabel[1];

  const standalone = body.match(/(?:^|[>\s])(?<!\d)(\d{6})(?!\d)(?:[<\s]|$)/m);
  return standalone?.[1] ?? "";
}

function decodeMessageText(raw: string) {
  return decodeHtmlEntities(stripHtml(decodeQuotedPrintable(raw)));
}

function decodeQuotedPrintable(raw: string) {
  const normalized = raw.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let index = 0; index < normalized.length; index += 1) {
    if (normalized[index] === "=" && /^[A-Fa-f0-9]{2}$/.test(normalized.slice(index + 1, index + 3))) {
      bytes.push(parseInt(normalized.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      bytes.push(normalized.charCodeAt(index));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function stripHtml(value: string) {
  return value
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function decodeMimeHeader(value: string) {
  return value.replace(/=\?([^?]+)\?([BQbq])\?([^?]+)\?=/g, (_match, charset: string, encoding: string, encoded: string) => {
    const buffer =
      encoding.toUpperCase() === "B"
        ? Buffer.from(encoded, "base64")
        : Buffer.from(String(encoded).replace(/_/g, " ").replace(/=([A-Fa-f0-9]{2})/g, (_: string, hex: string) => String.fromCharCode(parseInt(hex, 16))), "binary");
    return buffer.toString(/utf-?8/i.test(charset) ? "utf8" : "latin1");
  });
}
