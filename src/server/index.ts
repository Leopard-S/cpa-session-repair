import cors from "cors";
import express from "express";
import { z } from "zod";
import { parseEmailAccounts } from "../shared/accountParser.js";
import { createAuthService, readRuntimeAuthConfig } from "./auth.js";
import { ConfigStore } from "./configStore.js";
import { CODEX_QUOTA_PROBE_URL } from "./cpaClient.js";
import { attachFrontend } from "./frontend.js";
import { RepairJobManager } from "./repairJobs.js";

const configStore = new ConfigStore();
const jobs = new RepairJobManager();
const auth = createAuthService(readRuntimeAuthConfig());

const app = express();
app.set("trust proxy", 1);
app.use(cors());
app.use(express.json({ limit: "20mb" }));

const configSchema = z.object({
  cpaBaseUrl: z.string().optional(),
  managementKey: z.string().optional(),
  accountText: z.string().optional(),
  tokenOrder: z.enum(["client_id_refresh_token", "refresh_token_client_id"]).optional(),
  concurrency: z.number().min(1).max(8).optional(),
  headless: z.boolean().optional(),
  probeUrl: z.string().optional()
});

const actionSchema = z.object({
  cpaBaseUrl: z.string().min(1),
  managementKey: z.string().min(1),
  accountText: z.string().default(""),
  tokenOrder: z.enum(["client_id_refresh_token", "refresh_token_client_id"]).default("client_id_refresh_token"),
  concurrency: z.number().min(1).max(8).default(2),
  headless: z.boolean().default(true),
  probeUrl: z.string().default(CODEX_QUOTA_PROBE_URL)
});

const loginSchema = z.object({
  password: z.string().min(1)
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/auth/session", (req, res) => {
  res.json(auth.getSessionStatus(req));
});

app.post("/api/auth/login", (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const session = auth.login(body.password);
    if (!session) {
      res.status(401).json({ error: "invalid password" });
      return;
    }
    auth.attachSessionCookie(res, session.token);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/logout", (req, res) => {
  auth.logout(req);
  auth.clearSessionCookie(res);
  res.status(204).end();
});

app.use("/api", auth.requireSession());

app.get("/favicon.ico", (_req, res) => {
  res.redirect(302, "/favicon.svg");
});

app.get("/api/config", async (_req, res, next) => {
  try {
    res.json(await configStore.load());
  } catch (error) {
    next(error);
  }
});

app.put("/api/config", async (req, res, next) => {
  try {
    const config = configSchema.parse(req.body);
    res.json(await configStore.save(config));
  } catch (error) {
    next(error);
  }
});

app.post("/api/accounts/parse", (req, res, next) => {
  try {
    const body = z.object({
      accountText: z.string(),
      tokenOrder: z.enum(["client_id_refresh_token", "refresh_token_client_id"]).default("client_id_refresh_token")
    }).parse(req.body);
    res.json(parseEmailAccounts(body.accountText, { tokenOrder: body.tokenOrder }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/cpa/scan", async (req, res, next) => {
  try {
    const body = actionSchema.parse(req.body);
    const scan = await jobs.scan(body);
    res.json({
      entries: scan.entries,
      classified: {
        targets: scan.classified.targets.map((target) => ({
          name: target.name,
          email: target.email,
          hasEmailAccount: Boolean(target.account)
        })),
        ignored: scan.classified.ignored
      },
      parseErrors: scan.parseErrors
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/repair", async (req, res, next) => {
  try {
    const body = actionSchema.parse(req.body);
    await configStore.save(body);
    const job = jobs.create(body);
    res.status(202).json(job);
  } catch (error) {
    next(error);
  }
});

app.get("/api/jobs", (_req, res) => {
  res.json({ jobs: jobs.list() });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) {
    res.status(404).json({ error: "job not found" });
    return;
  }
  res.json(job);
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: "invalid request", issues: error.issues });
    return;
  }
  res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
});

await attachFrontend(app);

const port = Number(process.env.PORT || 8787);
app.listen(port, () => {
  console.log(`CPA Session Repair listening on http://127.0.0.1:${port}`);
});
