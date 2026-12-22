/** Verifies that sign-off cannot target a commit other than the reviewed head. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const reviewed = "a".repeat(40);

/** Runs the workflow's shell against a GitHub CLI stand-in that records status writes. */
function signOff(head: string, sha: string) {
  const dir = mkdtempSync(join(tmpdir(), "sign-off-"));
  try {
    const workflow = readFileSync(".github/workflows/supervisor-sign-off.yml", "utf8");
    const script = workflow.split("        run: |\n")[1]?.replace(/^ {10}/gm, "");
    if (!script) throw new Error("sign-off script missing");
    writeFileSync(join(dir, "gh"), '#!/bin/bash\nif [ "$1" = pr ]; then printf "%s\\n" "$HEAD"; else printf "%s\\n" "$@" > "$RECORD"; fi\n', { mode: 0o755 });
    const record = join(dir, "status");
    const result = spawnSync("bash", ["-c", script], {
      env: { ...process.env, PATH: `${dir}:${process.env["PATH"] ?? ""}`, HEAD: head, SHA: sha, PR: "123", REPO: "owner/repo", RUN_URL: "https://example.test/run", RECORD: record },
      encoding: "utf8",
    });
    let status = "";
    try { status = readFileSync(record, "utf8"); } catch { /* No status was posted. */ }
    return { result, status };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("supervisor sign-off", () => {
  it("posts success to the reviewed commit when it is still the head", () => {
    const { result, status } = signOff(reviewed, reviewed);
    expect(result.status).toBe(0);
    expect(status).toContain(`repos/owner/repo/statuses/${reviewed}`);
    expect(status).toContain("state=success");
  });

  it("does not post a status after the head changes", () => {
    const { result, status } = signOff("b".repeat(40), reviewed);
    expect(result.status).not.toBe(0);
    expect(status).toBe("");
  });

  it("rejects an abbreviated or malformed reviewed commit", () => {
    const { result, status } = signOff("abc", "abc");
    expect(result.status).not.toBe(0);
    expect(status).toBe("");
  });
});
