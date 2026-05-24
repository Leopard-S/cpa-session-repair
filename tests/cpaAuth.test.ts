import { describe, expect, it } from "vitest";
import { is401LikeAuth, isPlusAuth, makeCpaFileName } from "../src/shared/cpaAuth";

describe("CPA auth helpers", () => {
  it("detects plus auth from downloaded CPA JSON", () => {
    expect(isPlusAuth({ name: "codex-a.json" }, { type: "codex", plan_type: "plus" })).toBe(true);
    expect(isPlusAuth({ name: "codex-a.json" }, { type: "codex", plan_type: "free" })).toBe(false);
  });

  it("detects 401-like failed auth states from management entries", () => {
    expect(is401LikeAuth({ status: "error", status_message: "upstream returned 401 unauthorized" })).toBe(true);
    expect(is401LikeAuth({ status: "error", status_message: "token_invalidated" })).toBe(true);
    expect(is401LikeAuth({ status: "active", status_message: "" })).toBe(false);
  });

  it("creates stable safe CPA auth filenames", () => {
    expect(makeCpaFileName("Alice+test@Example.com", "plus")).toBe("codex-Alice_test_Example.com-plus.json");
  });
});
