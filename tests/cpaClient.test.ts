import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { CpaClient } from "../src/server/cpaClient";

describe("CpaClient", () => {
  it("probes Codex quota with the CPA-compatible default request", async () => {
    let receivedBody: Record<string, unknown> | undefined;
    let receivedAuth = "";

    const server = createServer(async (req, res) => {
      if (req.url !== "/v0/management/api-call") {
        res.statusCode = 404;
        res.end();
        return;
      }

      receivedAuth = String(req.headers.authorization ?? "");
      receivedBody = JSON.parse(await readRequestBody(req)) as Record<string, unknown>;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ status_code: 401, header: {}, body: "{\"status\":401}" }));
    });

    await listen(server);
    try {
      const { port } = server.address() as AddressInfo;
      const client = new CpaClient({ baseUrl: `http://127.0.0.1:${port}`, managementKey: "secret-key" });

      await client.probeAuth("auth-1");

      expect(receivedAuth).toBe("Bearer secret-key");
      expect(receivedBody).toMatchObject({
        auth_index: "auth-1",
        method: "GET",
        url: "https://chatgpt.com/backend-api/wham/usage",
        header: {
          Authorization: "Bearer $TOKEN$",
          "Content-Type": "application/json"
        }
      });
      expect(String((receivedBody?.header as Record<string, unknown>)?.["User-Agent"])).toContain("codex_cli_rs/");
    } finally {
      await close(server);
    }
  });
});

function readRequestBody(req: IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function listen(server: ReturnType<typeof createServer>) {
  return new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
}

function close(server: ReturnType<typeof createServer>) {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
