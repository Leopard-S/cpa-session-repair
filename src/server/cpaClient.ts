import type { CpaAuthJson, CpaManagementEntry } from "../shared/cpaAuth.js";

export interface CpaClientOptions {
  baseUrl: string;
  managementKey: string;
}

export interface CpaApiCallResponse {
  status_code: number;
  header: Record<string, string[]>;
  body: string;
}

export const CODEX_QUOTA_PROBE_URL = "https://chatgpt.com/backend-api/wham/usage";
const LEGACY_ACCOUNT_CHECK_PROBE_URL = "https://chatgpt.com/backend-api/accounts/check/v4";

export function normalizeProbeUrl(value?: string | null): string {
  const url = value?.trim();
  if (!url || url === LEGACY_ACCOUNT_CHECK_PROBE_URL) {
    return CODEX_QUOTA_PROBE_URL;
  }
  return url;
}

export function is401ProbeResponse(result: CpaApiCallResponse): boolean {
  const body = String(result.body || "").toLowerCase();
  return (
    result.status_code === 401 ||
    body.includes("\"status\":401") ||
    body.includes("token_invalidated") ||
    body.includes("authentication token has been invalidated")
  );
}

export class CpaClient {
  private readonly baseUrl: string;
  private readonly managementKey: string;

  constructor(options: CpaClientOptions) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, "");
    this.managementKey = options.managementKey.trim();
    if (!this.baseUrl) throw new Error("CPA URL is required");
    if (!this.managementKey) throw new Error("CPA management key is required");
  }

  async listAuthFiles(): Promise<CpaManagementEntry[]> {
    const result = await this.request<{ files?: CpaManagementEntry[] }>("/v0/management/auth-files");
    return Array.isArray(result.files) ? result.files : [];
  }

  async downloadAuthFile(name: string): Promise<CpaAuthJson | null> {
    const response = await this.rawRequest(`/v0/management/auth-files/download?name=${encodeURIComponent(name)}`);
    if (response.status === 404) return null;
    await assertOk(response);
    return (await response.json()) as CpaAuthJson;
  }

  async uploadAuthFile(name: string, auth: CpaAuthJson): Promise<void> {
    await this.request(`/v0/management/auth-files?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(auth, null, 2)
    });
  }

  async deleteAuthFile(name: string): Promise<void> {
    await this.request(`/v0/management/auth-files?name=${encodeURIComponent(name)}`, {
      method: "DELETE"
    });
  }

  async probeAuth(authIndex: string, probeUrl = CODEX_QUOTA_PROBE_URL): Promise<CpaApiCallResponse> {
    return this.request<CpaApiCallResponse>("/v0/management/api-call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        auth_index: authIndex,
        method: "GET",
        url: normalizeProbeUrl(probeUrl),
        header: {
          Authorization: "Bearer $TOKEN$",
          "Content-Type": "application/json",
          "User-Agent": "codex_cli_rs/0.76.0 (Debian 13.0.0; x86_64) WindowsTerminal"
        }
      })
    });
  }

  private async request<T>(pathname: string, init: RequestInit = {}): Promise<T> {
    const response = await this.rawRequest(pathname, init);
    await assertOk(response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private rawRequest(pathname: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.managementKey}`);
    headers.set("X-Management-Key", this.managementKey);
    const url = new URL(pathname, `${this.baseUrl}/`);
    return fetch(url, { ...init, headers });
  }
}

async function assertOk(response: Response) {
  if (response.ok) return;
  const text = await response.text().catch(() => "");
  throw new Error(`CPA request failed: ${response.status} ${response.statusText}${text ? ` - ${text}` : ""}`);
}
