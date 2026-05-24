import express from "express";
import { describe, expect, it } from "vitest";
import { SPA_FALLBACK_ROUTE } from "../src/server/frontend";

describe("frontend production routing", () => {
  it("uses the Express 5 wildcard form that also matches the root path", () => {
    expect(SPA_FALLBACK_ROUTE).toBe("/{*splat}");
  });

  it("registers the SPA fallback route without throwing in Express 5", () => {
    const app = express();
    expect(() => app.get(SPA_FALLBACK_ROUTE, (_req, res) => res.send("ok"))).not.toThrow();
  });
});
