import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Database,
  Eye,
  EyeOff,
  FileSearch,
  KeyRound,
  Loader2,
  LockKeyhole,
  LogOut,
  MailCheck,
  Play,
  RefreshCcw,
  Save,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserRoundCheck
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { parseEmailAccounts, type TokenOrder } from "../shared/accountParser";

interface AppConfig {
  cpaBaseUrl: string;
  managementKey: string;
  accountText: string;
  tokenOrder: TokenOrder;
  concurrency: number;
  headless: boolean;
  probeUrl: string;
}

interface AuthSession {
  authenticated: boolean;
  expiresAt?: string;
}

interface ScanResponse {
  entries: Array<Record<string, unknown>>;
  classified: {
    targets: Array<{ name: string; email: string; hasEmailAccount: boolean }>;
    ignored: Array<{ name: string; reason: string }>;
  };
  parseErrors: Array<{ line: number; message: string }>;
}

interface RepairJob {
  id: string;
  state: "queued" | "running" | "completed" | "failed";
  createdAt: string;
  updatedAt: string;
  summary: { total: number; success: number; skipped: number; failed: number };
  steps: Array<{
    id: string;
    fileName: string;
    email: string;
    state: "queued" | "running" | "success" | "skipped" | "failed";
    message: string;
  }>;
  error?: string;
}

const emptyConfig: AppConfig = {
  cpaBaseUrl: "",
  managementKey: "",
  accountText: "",
  tokenOrder: "client_id_refresh_token",
  concurrency: 2,
  headless: true,
  probeUrl: "https://chatgpt.com/backend-api/wham/usage"
};

export function App() {
  const [auth, setAuth] = useState<AuthSession | null>(null);
  const [config, setConfig] = useState<AppConfig>(emptyConfig);
  const [showKey, setShowKey] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loginPassword, setLoginPassword] = useState("");
  const [scan, setScan] = useState<ScanResponse | null>(null);
  const [job, setJob] = useState<RepairJob | null>(null);
  const [busy, setBusy] = useState<"save" | "scan" | "repair" | null>(null);
  const [authBusy, setAuthBusy] = useState<"login" | "logout" | "bootstrap" | null>("bootstrap");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const parsed = useMemo(
    () => parseEmailAccounts(config.accountText, { tokenOrder: config.tokenOrder }),
    [config.accountText, config.tokenOrder]
  );

  const canOperate = Boolean(config.cpaBaseUrl.trim() && config.managementKey.trim());
  const missingMatchedAccounts = scan?.classified.targets.filter((item) => !item.hasEmailAccount).length ?? 0;
  const ignoredCount = scan?.classified.ignored.length ?? 0;

  useEffect(() => {
    void bootstrap();
  }, []);

  useEffect(() => {
    if (!auth?.authenticated || !job || job.state === "completed" || job.state === "failed") return;
    const timer = window.setInterval(() => {
      void request<RepairJob>(`/api/jobs/${job.id}`)
        .then(setJob)
        .catch(handleRequestError);
    }, 1800);
    return () => window.clearInterval(timer);
  }, [auth, job]);

  async function bootstrap() {
    setAuthBusy("bootstrap");
    setError("");
    try {
      const session = await request<AuthSession>("/api/auth/session");
      setAuth(session);
      if (session.authenticated) {
        await loadConfig();
      }
    } catch (requestError) {
      setAuth({ authenticated: false });
      setError(messageFromError(requestError));
    } finally {
      setAuthBusy(null);
    }
  }

  async function loadConfig() {
    setConfig(await request<AppConfig>("/api/config"));
  }

  async function saveConfig() {
    await run("save", async () => {
      setConfig(await request<AppConfig>("/api/config", { method: "PUT", body: config }));
      setNotice("Configuration saved.");
    });
  }

  async function scanCpa() {
    await run("scan", async () => {
      const result = await request<ScanResponse>("/api/cpa/scan", { method: "POST", body: config });
      setScan(result);
      setNotice(`Scan complete: ${result.classified.targets.length} repair target(s).`);
    });
  }

  async function startRepair() {
    await run("repair", async () => {
      const result = await request<RepairJob>("/api/repair", { method: "POST", body: config });
      setJob(result);
      setNotice("Repair job started.");
    });
  }

  async function login() {
    setAuthBusy("login");
    setError("");
    setNotice("");
    try {
      await request("/api/auth/login", {
        method: "POST",
        body: { password: loginPassword }
      });
      const session = await request<AuthSession>("/api/auth/session");
      setAuth(session);
      await loadConfig();
      setLoginPassword("");
      setNotice("Signed in.");
    } catch (requestError) {
      setError(messageFromError(requestError));
    } finally {
      setAuthBusy(null);
    }
  }

  async function logout() {
    setAuthBusy("logout");
    setError("");
    setNotice("");
    try {
      await request("/api/auth/logout", { method: "POST" });
    } catch {
      // Logout should still clear local state if the server session is already gone.
    } finally {
      setAuthBusy(null);
      clearProtectedState();
      setAuth({ authenticated: false });
      setNotice("Signed out.");
    }
  }

  async function run(kind: "save" | "scan" | "repair", action: () => Promise<void>) {
    setBusy(kind);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (requestError) {
      handleRequestError(requestError);
    } finally {
      setBusy(null);
    }
  }

  function handleRequestError(requestError: unknown) {
    if (isRequestError(requestError) && requestError.status === 401) {
      clearProtectedState();
      setAuth({ authenticated: false });
      setError("Session expired. Sign in again.");
      return;
    }
    setError(messageFromError(requestError));
  }

  function clearProtectedState() {
    setConfig(emptyConfig);
    setScan(null);
    setJob(null);
  }

  if (authBusy === "bootstrap" || auth === null) {
    return (
      <main className="auth-shell">
        <section className="auth-card auth-card-loading" aria-live="polite">
          <Loader2 className="spin" size={24} />
          <h1>Checking admin session</h1>
          <p>Loading the protected console.</p>
        </section>
      </main>
    );
  }

  if (!auth.authenticated) {
    return (
      <main className="auth-shell">
        <section className="auth-card" aria-labelledby="login-title">
          <div className="auth-header">
            <div className="brand-mark">
              <ShieldCheck size={22} />
            </div>
            <div>
              <p>Protected access</p>
              <h1 id="login-title">CPA Session Repair</h1>
            </div>
          </div>
          <div className="auth-copy">
            <h2>Administrator sign-in</h2>
            <p>Enter the deployment password to unlock CPA scan, mailbox checks, and session repair actions.</p>
          </div>
          <label className="field">
            <span>Admin password</span>
            <div className="secret-field">
              <input
                type={showPassword ? "text" : "password"}
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                placeholder="Enter admin password"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && loginPassword.trim() && authBusy !== "login") {
                    void login();
                  }
                }}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={showPassword ? "Hide admin password" : "Show admin password"}
                title={showPassword ? "Hide admin password" : "Show admin password"}
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
          {error && (
            <div className="inline-error" role="alert">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="banner success" role="status">
              <CheckCircle2 size={18} />
              <span>{notice}</span>
            </div>
          )}
          <button className="auth-submit" onClick={login} disabled={!loginPassword.trim() || authBusy === "login"}>
            {authBusy === "login" ? <Loader2 className="spin" size={18} /> : <LockKeyhole size={18} />}
            Sign in
          </button>
          <div className="auth-meta">
            <span>HTTP-only session cookie</span>
            <span>Server-side password gate</span>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="app-frame">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <RefreshCcw size={21} />
          </div>
          <div>
            <p>Protected admin console</p>
            <h1>CPA Session Repair</h1>
          </div>
        </div>
        <div className="topbar-right">
          <div className="topbar-status" aria-label="Current scope">
            <StatusPill label={`${parsed.accounts.length} accounts`} tone="neutral" icon={<UserRoundCheck />} />
            <StatusPill label={`${scan?.classified.targets.length ?? 0} targets`} tone="warning" icon={<ShieldAlert />} />
            <StatusPill label={auth.expiresAt ? `session live` : `session active`} tone="success" icon={<ShieldCheck />} />
          </div>
          <button className="secondary-button" onClick={scanCpa} disabled={!canOperate || busy === "scan"}>
            {busy === "scan" ? <Loader2 className="spin" size={18} /> : <FileSearch size={18} />}
            Scan CPA
          </button>
          <button
            className="danger-button"
            onClick={startRepair}
            disabled={!canOperate || parsed.errors.length > 0 || busy === "repair"}
          >
            {busy === "repair" ? <Loader2 className="spin" size={18} /> : <Play size={18} />}
            Start repair
          </button>
          <button className="ghost-button" onClick={logout} disabled={authBusy === "logout"}>
            {authBusy === "logout" ? <Loader2 className="spin" size={18} /> : <LogOut size={18} />}
            Sign out
          </button>
        </div>
      </header>

      {(notice || error) && (
        <div className={error ? "banner error" : "banner success"} role={error ? "alert" : "status"}>
          {error ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
          <span>{error || notice}</span>
        </div>
      )}

      <section className="settings-band" aria-label="Connection and execution settings">
        <div className="band-title">
          <SlidersHorizontal size={18} />
          <span>Connection</span>
        </div>
        <label className="field wide">
          <span>CPA URL</span>
          <input
            value={config.cpaBaseUrl}
            onChange={(event) => setConfig({ ...config, cpaBaseUrl: event.target.value })}
            placeholder="https://cpa.example.com"
          />
        </label>
        <label className="field key-field">
          <span>Management key</span>
          <div className="secret-field">
            <input
              type={showKey ? "text" : "password"}
              value={config.managementKey}
              onChange={(event) => setConfig({ ...config, managementKey: event.target.value })}
              placeholder="CPA management key"
            />
            <button
              type="button"
              className="icon-button"
              aria-label={showKey ? "Hide management key" : "Show management key"}
              title={showKey ? "Hide management key" : "Show management key"}
              onClick={() => setShowKey((value) => !value)}
            >
              {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
        </label>
        <label className="field probe-field">
          <span>401 probe URL</span>
          <input
            value={config.probeUrl}
            onChange={(event) => setConfig({ ...config, probeUrl: event.target.value })}
          />
        </label>
        <label className="field compact">
          <span>Import order</span>
          <select
            value={config.tokenOrder}
            onChange={(event) => setConfig({ ...config, tokenOrder: event.target.value as TokenOrder })}
          >
            <option value="client_id_refresh_token">client_id first</option>
            <option value="refresh_token_client_id">refresh_token first</option>
          </select>
        </label>
        <label className="field tiny">
          <span>Concurrency</span>
          <input
            type="number"
            min={1}
            max={8}
            value={config.concurrency}
            onChange={(event) => setConfig({ ...config, concurrency: Number(event.target.value) })}
          />
        </label>
        <label className="switch-row">
          <input
            type="checkbox"
            checked={config.headless}
            onChange={(event) => setConfig({ ...config, headless: event.target.checked })}
          />
          <span>Headless</span>
        </label>
        <button className="save-button" onClick={saveConfig} disabled={busy === "save"}>
          {busy === "save" ? <Loader2 className="spin" size={18} /> : <Save size={18} />}
          Save
        </button>
      </section>

      <section className="desktop-workbench">
        <section className="panel accounts-panel">
          <PanelHead
            icon={<KeyRound size={18} />}
            title="Outlook accounts"
            badge={
              <StatusPill
                label={`${parsed.errors.length} parse error(s)`}
                tone={parsed.errors.length ? "danger" : "success"}
                icon={parsed.errors.length ? <AlertTriangle /> : <CheckCircle2 />}
              />
            }
          />
          <textarea
            value={config.accountText}
            onChange={(event) => setConfig({ ...config, accountText: event.target.value })}
            spellCheck={false}
            placeholder="email----password----client_id----refresh_token"
          />
          <div className="parse-footer">
            <span>{parsed.accounts.length} ready account(s)</span>
            <span>{config.tokenOrder === "client_id_refresh_token" ? "client_id first" : "refresh_token first"}</span>
            <span>{config.headless ? "Headless login" : "Visible login"}</span>
          </div>
          {parsed.errors.length > 0 && (
            <div className="inline-error">
              <AlertTriangle size={16} />
              <span>
                Line {parsed.errors[0].line}: {parsed.errors[0].message}
              </span>
            </div>
          )}
        </section>

        <section className="center-stack">
          <section className="panel scan-panel">
            <PanelHead
              icon={<SearchCheck size={18} />}
              title="CPA 401 scan"
              badge={
                <StatusPill
                  label={scan ? "scanned" : "waiting"}
                  tone={scan ? "success" : "neutral"}
                  icon={scan ? <CheckCircle2 /> : <CircleDot />}
                />
              }
            />
            <div className="table-shell">
              <table>
                <thead>
                  <tr>
                    <th>Auth file</th>
                    <th>Email</th>
                    <th>Match</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(scan?.classified.targets ?? []).map((target) => (
                    <tr key={target.name}>
                      <td className="mono-cell">{target.name}</td>
                      <td>{target.email}</td>
                      <td>
                        <StatusPill
                          label={target.hasEmailAccount ? "matched" : "missing account"}
                          tone={target.hasEmailAccount ? "success" : "danger"}
                          icon={target.hasEmailAccount ? <CheckCircle2 /> : <AlertTriangle />}
                        />
                      </td>
                      <td>{target.hasEmailAccount ? "Check mailbox and refresh session" : "Import the matching Outlook account first"}</td>
                    </tr>
                  ))}
                  {!scan && <SkeletonRows />}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel job-panel">
            <PanelHead
              icon={<Activity size={18} />}
              title="Repair jobs"
              badge={
                job ? (
                  <StatusPill label={titleCase(job.state)} tone={jobTone(job.state)} icon={job.state === "running" ? <Loader2 className="spin" /> : <Activity />} />
                ) : (
                  <StatusPill label="Idle" tone="neutral" icon={<CircleDot />} />
                )
              }
            />
            {job ? (
              <>
                <div className="job-summary">
                  <span>{job.summary.total} total</span>
                  <span>{job.summary.success} success</span>
                  <span>{job.summary.skipped} skipped</span>
                  <span>{job.summary.failed} failed</span>
                </div>
                {job.error && (
                  <div className="inline-error">
                    <AlertTriangle size={16} />
                    <span>{job.error}</span>
                  </div>
                )}
                <div className="table-shell">
                  <table>
                    <thead>
                      <tr>
                        <th>State</th>
                        <th>Email</th>
                        <th>File</th>
                        <th>Message</th>
                      </tr>
                    </thead>
                    <tbody>
                      {job.steps.map((step) => (
                        <tr key={step.id}>
                          <td>
                            <StatusPill label={titleCase(step.state)} tone={stepTone(step.state)} icon={stepIcon(step.state)} />
                          </td>
                          <td>{step.email}</td>
                          <td className="mono-cell">{step.fileName}</td>
                          <td>{step.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="table-shell muted-table">
                <table>
                  <thead>
                    <tr>
                      <th>State</th>
                      <th>Email</th>
                      <th>File</th>
                      <th>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    <JobSkeletonRows />
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </section>

        <aside className="side-rail">
          <section className="panel summary-panel">
            <PanelHead icon={<Activity size={18} />} title="Run summary" />
            <div className="metric-grid" aria-label="Current runtime summary">
              <Metric icon={<MailCheck />} label="Imported accounts" value={parsed.accounts.length} />
              <Metric icon={<Database />} label="CPA files" value={scan?.entries.length ?? 0} tone="blue" />
              <Metric icon={<ShieldAlert />} label="401 targets" value={scan?.classified.targets.length ?? 0} tone="warning" />
              <Metric icon={<AlertTriangle />} label="Missing matches" value={missingMatchedAccounts} tone="danger" />
            </div>
            <div className="run-notes">
              <div>
                <span>Concurrency</span>
                <strong>{config.concurrency}</strong>
              </div>
              <div>
                <span>Login mode</span>
                <strong>{config.headless ? "Headless" : "Visible"}</strong>
              </div>
              <div>
                <span>Ignored files</span>
                <strong>{ignoredCount}</strong>
              </div>
            </div>
          </section>

          <section className="panel detail-panel">
            <PanelHead icon={<ShieldAlert size={18} />} title="Edge cases" />
            <div className="mini-list">
              {parsed.errors.length > 0 ? (
                parsed.errors.slice(0, 4).map((item) => (
                  <div key={`${item.line}-${item.message}`} className="mini-item danger">
                    <span>Line {item.line}</span>
                    <strong>{item.message}</strong>
                  </div>
                ))
              ) : (
                <div className="mini-item success">
                  <span>Account import</span>
                  <strong>No parse errors in the current input</strong>
                </div>
              )}
              {(scan?.classified.ignored ?? []).slice(0, 5).map((item) => (
                <div key={item.name} className="mini-item">
                  <span>{item.name}</span>
                  <strong>{item.reason}</strong>
                </div>
              ))}
              {!scan && (
                <div className="mini-item">
                  <span>CPA scan</span>
                  <strong>Run a scan to list enabled Outlook auth files that still look like 401 sessions</strong>
                </div>
              )}
            </div>
          </section>
        </aside>
      </section>
    </main>
  );
}

function PanelHead({ icon, title, badge }: { icon: React.ReactNode; title: string; badge?: React.ReactNode }) {
  return (
    <div className="panel-head">
      <div className="panel-title">
        {icon}
        <h2>{title}</h2>
      </div>
      {badge}
    </div>
  );
}

function Metric({
  icon,
  label,
  value,
  tone = "neutral"
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  tone?: "neutral" | "blue" | "warning" | "danger";
}) {
  return (
    <div className={`metric ${tone}`}>
      <span className="metric-icon">{icon}</span>
      <span className="metric-label">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function SkeletonRows() {
  return (
    <>
      {[
        "Waiting for the first CPA scan",
        "Enabled Outlook 401 targets will appear here",
        "Matching accounts can then be repaired",
        "",
        "",
        "",
        ""
      ].map((text, index) => (
        <tr key={`scan-placeholder-${index}`} className="placeholder-row">
          <td>
            <span />
          </td>
          <td>{text}</td>
          <td>
            <span />
          </td>
          <td>
            <span />
          </td>
        </tr>
      ))}
    </>
  );
}

function JobSkeletonRows() {
  return (
    <>
      {["Waiting to start", "Mailbox check", "ChatGPT login", "CPA upload", "", ""].map((text, index) => (
        <tr key={`${text}-${index}`} className="placeholder-row">
          <td>
            <span />
          </td>
          <td>{text}</td>
          <td>
            <span />
          </td>
          <td>
            <span />
          </td>
        </tr>
      ))}
    </>
  );
}

function StatusPill({ label, tone, icon }: { label: string; tone: string; icon: React.ReactNode }) {
  return (
    <span className={`status-pill ${tone}`}>
      {icon}
      {label}
    </span>
  );
}

function jobTone(state: RepairJob["state"]) {
  if (state === "completed") return "success";
  if (state === "failed") return "danger";
  if (state === "running") return "warning";
  return "neutral";
}

function stepTone(state: RepairJob["steps"][number]["state"]) {
  if (state === "success") return "success";
  if (state === "failed") return "danger";
  if (state === "skipped") return "neutral";
  if (state === "running") return "warning";
  return "neutral";
}

function stepIcon(state: RepairJob["steps"][number]["state"]) {
  if (state === "success") return <CheckCircle2 />;
  if (state === "failed") return <AlertTriangle />;
  if (state === "skipped") return <ShieldAlert />;
  if (state === "running") return <Loader2 className="spin" />;
  return <Activity />;
}

function titleCase(value: string) {
  return value
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

function isRequestError(error: unknown): error is RequestError {
  return error instanceof RequestError;
}

function messageFromError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function request<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new RequestError(typeof data.error === "string" ? data.error : `Request failed: ${response.status}`, response.status);
  }
  return data as T;
}
