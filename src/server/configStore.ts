import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { TokenOrder } from "../shared/accountParser.js";
import { CODEX_QUOTA_PROBE_URL, normalizeProbeUrl } from "./cpaClient.js";

export interface AppConfig {
  cpaBaseUrl: string;
  managementKey: string;
  accountText: string;
  tokenOrder: TokenOrder;
  concurrency: number;
  headless: boolean;
  probeUrl: string;
}

interface StoredConfig {
  cpaBaseUrl?: string;
  managementKey?: string;
  accountText?: string;
  tokenOrder?: TokenOrder;
  concurrency?: number;
  headless?: boolean;
  probeUrl?: string;
}

const defaultProbeUrl = CODEX_QUOTA_PROBE_URL;

export class ConfigStore {
  private readonly dataDir: string;
  private readonly configPath: string;
  private readonly keyPath: string;

  constructor(dataDir = path.join(process.cwd(), "data")) {
    this.dataDir = dataDir;
    this.configPath = path.join(dataDir, "config.json");
    this.keyPath = path.join(dataDir, "app.key");
  }

  async load(): Promise<AppConfig> {
    await mkdir(this.dataDir, { recursive: true });
    if (!existsSync(this.configPath)) {
      return defaultConfig();
    }

    const stored = JSON.parse(await readFile(this.configPath, "utf8")) as StoredConfig;
    return {
      cpaBaseUrl: stored.cpaBaseUrl ?? "",
      managementKey: await this.decrypt(stored.managementKey ?? ""),
      accountText: await this.decrypt(stored.accountText ?? ""),
      tokenOrder: stored.tokenOrder ?? "client_id_refresh_token",
      concurrency: clampConcurrency(stored.concurrency),
      headless: stored.headless ?? true,
      probeUrl: normalizeProbeUrl(stored.probeUrl ?? defaultProbeUrl)
    };
  }

  async save(config: Partial<AppConfig>): Promise<AppConfig> {
    const current = await this.load();
    const next: AppConfig = {
      ...current,
      ...config,
      concurrency: clampConcurrency(config.concurrency ?? current.concurrency),
      tokenOrder: config.tokenOrder ?? current.tokenOrder,
      headless: config.headless ?? current.headless,
      probeUrl: normalizeProbeUrl(config.probeUrl || current.probeUrl || defaultProbeUrl),
      cpaBaseUrl: config.cpaBaseUrl?.trim() ?? current.cpaBaseUrl
    };

    const stored: StoredConfig = {
      cpaBaseUrl: next.cpaBaseUrl,
      managementKey: await this.encrypt(next.managementKey),
      accountText: await this.encrypt(next.accountText),
      tokenOrder: next.tokenOrder,
      concurrency: next.concurrency,
      headless: next.headless,
      probeUrl: next.probeUrl
    };
    await writeFile(this.configPath, `${JSON.stringify(stored, null, 2)}\n`, "utf8");
    return next;
  }

  private async getKey(): Promise<Buffer> {
    await mkdir(this.dataDir, { recursive: true });
    if (existsSync(this.keyPath)) {
      return Buffer.from((await readFile(this.keyPath, "utf8")).trim(), "base64url");
    }
    const key = randomBytes(32);
    await writeFile(this.keyPath, key.toString("base64url"), { encoding: "utf8", mode: 0o600 });
    return key;
  }

  private async encrypt(value: string): Promise<string> {
    if (!value) return "";
    const key = await this.getKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ["v1", iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(":");
  }

  private async decrypt(value: string): Promise<string> {
    if (!value) return "";
    const [version, ivText, tagText, encryptedText] = value.split(":");
    if (version !== "v1" || !ivText || !tagText || !encryptedText) {
      return value;
    }
    const key = await this.getKey();
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64url"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedText, "base64url")),
      decipher.final()
    ]).toString("utf8");
  }
}

function defaultConfig(): AppConfig {
  return {
    cpaBaseUrl: "",
    managementKey: "",
    accountText: "",
    tokenOrder: "client_id_refresh_token",
    concurrency: 2,
    headless: true,
    probeUrl: defaultProbeUrl
  };
}

function clampConcurrency(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 2;
  return Math.max(1, Math.min(8, n));
}
