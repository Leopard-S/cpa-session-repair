import { randomUUID } from "node:crypto";
import { parseEmailAccounts, type TokenOrder } from "../shared/accountParser.js";
import { isEnabledAuth, isOutlookAuth, makeCpaFileName, type CpaAuthJson, type CpaManagementEntry } from "../shared/cpaAuth.js";
import { classifyCpaAuthEntries, type CpaRepairTarget } from "../shared/cpaScan.js";
import { sessionToCpaAuth } from "../shared/sessionToCpa.js";
import { loginChatGpt } from "./chatgptLogin.js";
import { CpaClient, is401ProbeResponse } from "./cpaClient.js";
import { checkAccessDeactivated } from "./outlook.js";

export interface RepairRequest {
  cpaBaseUrl: string;
  managementKey: string;
  accountText: string;
  tokenOrder: TokenOrder;
  concurrency: number;
  headless: boolean;
  probeUrl: string;
}

export type JobState = "queued" | "running" | "completed" | "failed";
export type StepState = "queued" | "running" | "success" | "skipped" | "failed";

export interface RepairStep {
  id: string;
  fileName: string;
  email: string;
  state: StepState;
  message: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface RepairJob {
  id: string;
  state: JobState;
  createdAt: string;
  updatedAt: string;
  summary: {
    total: number;
    success: number;
    skipped: number;
    failed: number;
  };
  steps: RepairStep[];
  scan?: ScanResult;
  error?: string;
}

export interface ScanResult {
  entries: CpaManagementEntry[];
  authFiles: Record<string, CpaAuthJson | null>;
  targets: number;
  ignored: number;
}

export class RepairJobManager {
  private readonly jobs = new Map<string, RepairJob>();

  create(request: RepairRequest): RepairJob {
    const job: RepairJob = {
      id: randomUUID(),
      state: "queued",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      summary: { total: 0, success: 0, skipped: 0, failed: 0 },
      steps: []
    };
    this.jobs.set(job.id, job);
    void this.run(job, request);
    return job;
  }

  get(id: string) {
    return this.jobs.get(id);
  }

  list() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async scan(request: Pick<RepairRequest, "cpaBaseUrl" | "managementKey" | "accountText" | "tokenOrder" | "probeUrl">) {
    const parsed = parseEmailAccounts(request.accountText, { tokenOrder: request.tokenOrder });
    const client = new CpaClient({ baseUrl: request.cpaBaseUrl, managementKey: request.managementKey });
    const entries = await client.listAuthFiles();
    const authFiles = await downloadAuthFiles(client, entries);
    await probeEntries(client, entries, authFiles, request.probeUrl);
    const classified = classifyCpaAuthEntries({ entries, authFiles, emailAccounts: parsed.accounts });
    return {
      entries,
      authFiles,
      classified,
      parseErrors: parsed.errors
    };
  }

  private async run(job: RepairJob, request: RepairRequest) {
    this.patchJob(job, { state: "running" });
    try {
      const parsed = parseEmailAccounts(request.accountText, { tokenOrder: request.tokenOrder });
      if (parsed.errors.length > 0) {
        throw new Error(`Account input contains ${parsed.errors.length} invalid line(s)`);
      }

      const client = new CpaClient({ baseUrl: request.cpaBaseUrl, managementKey: request.managementKey });
      const entries = await client.listAuthFiles();
      const authFiles = await downloadAuthFiles(client, entries);
      await probeEntries(client, entries, authFiles, request.probeUrl);
      const classified = classifyCpaAuthEntries({ entries, authFiles, emailAccounts: parsed.accounts });

      job.scan = {
        entries,
        authFiles,
        targets: classified.targets.length,
        ignored: classified.ignored.length
      };
      job.steps = classified.targets.map((target) => ({
        id: randomUUID(),
        fileName: target.name,
        email: target.email,
        state: "queued",
        message: target.account ? "Waiting to check Outlook mailbox" : "No matching imported Outlook account"
      }));
      job.summary.total = job.steps.length;
      this.touch(job);

      const loginQueue: Array<{ target: CpaRepairTarget; index: number }> = [];
      const indexedTargets = classified.targets.map((target, index) => ({ target, index }));

      await runPool(indexedTargets, request.concurrency, async ({ target, index }) => {
        const step = job.steps[index];
        if (!target.account) {
          this.finishStep(job, step, "skipped", "No matching imported Outlook account");
          return;
        }

        this.startStep(job, step, "Checking Outlook mailbox for Access Deactivated");

        try {
          const access = await checkAccessDeactivated(target.account);
          if (access.found) {
            await client.deleteAuthFile(target.name);
            this.finishStep(job, step, "skipped", `Outlook contains Access Deactivated; deleted ${target.name}`);
            return;
          }

          step.state = "queued";
          step.message = "Outlook clear; waiting for ChatGPT login";
          this.touch(job);
          loginQueue.push({ target, index });
        } catch (error) {
          this.finishStep(job, step, "failed", `Outlook mail check failed: ${errorMessage(error)}`);
        }
      });

      loginQueue.sort((a, b) => a.index - b.index);
      await runPool(loginQueue, request.concurrency, async ({ target, index }) => {
        const step = job.steps[index];
        if (!target.account) return;

        this.startStep(job, step, "Outlook clear; signing in to ChatGPT");

        try {
          const login = await loginChatGpt(target.account, { headless: request.headless });
          const cpaAuth = sessionToCpaAuth(login.session);

          if ((target.auth?.plan_type === "plus" || target.auth?.chatgpt_plan_type === "plus") && cpaAuth.plan_type !== "plus") {
            cpaAuth.plan_type = "plus";
            cpaAuth.chatgpt_plan_type = "plus";
          }

          const fileName = target.name || makeCpaFileName(cpaAuth.email, cpaAuth.plan_type);
          await client.uploadAuthFile(fileName, cpaAuth);
          this.finishStep(job, step, "success", formatRefreshMessage(fileName, login.via, login.protocolError));
        } catch (error) {
          this.finishStep(job, step, "failed", `Outlook clear; ChatGPT login failed: ${errorMessage(error)}`);
        }
      });

      this.patchJob(job, { state: "completed" });
    } catch (error) {
      for (const step of job.steps) {
        if (step.state === "running") {
          step.state = "failed";
          step.message = errorMessage(error);
          step.finishedAt = new Date().toISOString();
        }
      }
      job.summary.failed = job.steps.filter((step) => step.state === "failed").length;
      job.summary.success = job.steps.filter((step) => step.state === "success").length;
      job.summary.skipped = job.steps.filter((step) => step.state === "skipped").length;
      this.patchJob(job, {
        state: "failed",
        error: errorMessage(error)
      });
    }
  }

  private startStep(job: RepairJob, step: RepairStep, message: string) {
    step.state = "running";
    step.message = message;
    step.startedAt ??= new Date().toISOString();
    this.touch(job);
  }

  private finishStep(job: RepairJob, step: RepairStep, state: StepState, message: string) {
    step.state = state;
    step.message = message;
    step.finishedAt = new Date().toISOString();
    job.summary.success = job.steps.filter((item) => item.state === "success").length;
    job.summary.skipped = job.steps.filter((item) => item.state === "skipped").length;
    job.summary.failed = job.steps.filter((item) => item.state === "failed").length;
    this.touch(job);
  }

  private patchJob(job: RepairJob, patch: Partial<RepairJob>) {
    Object.assign(job, patch);
    this.touch(job);
  }

  private touch(job: RepairJob) {
    job.updatedAt = new Date().toISOString();
  }
}

async function downloadAuthFiles(client: CpaClient, entries: CpaManagementEntry[]) {
  const out: Record<string, CpaAuthJson | null> = {};
  await runPool(entries, 6, async (entry) => {
    const name = typeof entry.name === "string" ? entry.name : "";
    if (!name) return;
    try {
      out[name] = await client.downloadAuthFile(name);
    } catch {
      out[name] = null;
    }
  });
  return out;
}

async function probeEntries(
  client: CpaClient,
  entries: CpaManagementEntry[],
  authFiles: Record<string, CpaAuthJson | null>,
  probeUrl: string
) {
  await runPool(entries, 4, async (entry) => {
    const name = typeof entry.name === "string" ? entry.name : "";
    const auth = name ? authFiles[name] ?? null : null;
    if (!isEnabledAuth(entry, auth) || !isOutlookAuth(entry, auth)) return;

    const authIndex = typeof entry.auth_index === "string" ? entry.auth_index : "";
    if (!authIndex || !probeUrl) return;

    try {
      const result = await client.probeAuth(authIndex, probeUrl);
      entry.probe_status_code = result.status_code;
      if (is401ProbeResponse(result)) {
        entry.status = "error";
        entry.status_message = [entry.status_message, `probe returned ${result.status_code}`, shortProbeBody(result.body)]
          .filter(Boolean)
          .join("; ");
      }
    } catch (error) {
      entry.probe_error = errorMessage(error);
    }
  });
}

function formatRefreshMessage(fileName: string, via: "protocol" | "browser", protocolError?: string) {
  if (via === "browser" && protocolError) {
    return `Refreshed ${fileName} via browser (protocol fallback: ${protocolError})`;
  }
  return `Refreshed ${fileName} via ${via}`;
}

function shortProbeBody(body: string): string {
  return String(body || "").replace(/\s+/g, " ").trim().slice(0, 220);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<void>) {
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index], index);
    }
  });
  await Promise.all(workers);
}
