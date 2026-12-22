/**
 * Posting checks consume the poster's exact dry-run strings before a draft can
 * be replaced. GitHub's review API documentation describes body fields but does
 * not state a numeric limit:
 * https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request
 * The 65,536-character ceiling is the limit GitHub enforces on review, issue and
 * pull request bodies; it rejects longer ones with "body is too long (maximum is
 * 65536 characters)". Apply the same conservative ceiling to each inline comment.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/** Invoke the repository command with only disposable files and an isolated home. */
function check(plan: unknown) {
  const root = mkdtempSync(join(tmpdir(), "post-length-"));
  try {
    const home = join(root, "home");
    mkdirSync(home);
    const path = join(root, "plan.json");
    writeFileSync(path, JSON.stringify(plan));
    return spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./check-post-length.ts", import.meta.url)),
        "--plan",
        path,
      ],
      { encoding: "utf8", env: { HOME: home } },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("posting payload length", () => {
  it.each(["body", "inline"])(
    "accepts a %s exactly at the ceiling",
    (target) => {
      const result = check({
        mode: "dry-run",
        body: target === "body" ? "x".repeat(65_536) : "summary",
        threads: [
          { body: target === "inline" ? "x".repeat(65_536) : "inline" },
        ],
        demotions: [],
      });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain("65536");
    },
  );

  it.each(["body", "inline"])(
    "stops a %s one character over the ceiling",
    (target) => {
      const result = check({
        mode: "dry-run",
        body: target === "body" ? "x".repeat(65_537) : "summary",
        threads: [
          { body: target === "inline" ? "x".repeat(65_537) : "inline" },
        ],
        demotions: [],
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/STOP.*65537.*65536/s);
      expect(result.stderr).toContain("before posting");
    },
  );

  it.each([
    {},
    { mode: "batch", body: "ok", threads: [], demotions: [] },
    { mode: "dry-run", body: null, threads: [], demotions: [] },
    { mode: "dry-run", body: "ok", threads: [{}], demotions: [] },
  ])("stops an incomplete or non-dry-run plan", (plan) => {
    const result = check(plan);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Invalid dry-run plan");
  });
});
