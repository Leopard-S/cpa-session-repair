import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigStore } from "../src/server/configStore";

describe("ConfigStore", () => {
  it("migrates the legacy account-check probe URL to the Codex quota probe URL", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cpa-session-repair-"));
    try {
      await writeFile(
        path.join(dir, "config.json"),
        JSON.stringify({ probeUrl: "https://chatgpt.com/backend-api/accounts/check/v4" }),
        "utf8"
      );

      const config = await new ConfigStore(dir).load();

      expect(config.probeUrl).toBe("https://chatgpt.com/backend-api/wham/usage");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
