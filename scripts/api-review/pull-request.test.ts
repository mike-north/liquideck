/**
 * Tests for gathering API review material from a pull request, against a real
 * temporary git repository and a stand-in for `gh`.
 *
 * @see https://cli.github.com/manual/gh_pr_view
 * @see https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files
 * @see https://git-scm.com/docs/git-diff
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { gatherMaterial, type Tools } from "./pull-request.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** Run git in a repository with a fixed identity. */
const gitIn = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

const REPORT = "packages/core/etc/core.api.md";
const REPORT_BEFORE = "// @public\nexport interface Thing {\n    a: string;\n}\n";

/**
 * Build a repository whose pull request adds `fillerFiles` non-report files
 * (named so they sort before the report) and a report change, and return the
 * tools plus the `changedFiles` count `gh` would report.
 */
function pullRequestWith(fillerFiles: number, reportAfter: string, ghChangedFiles?: number, renamed = false, sourceFiles: Readonly<Record<string, string>> = {}): Tools {
  const root = mkdtempSync(join(tmpdir(), "api-review-"));
  roots.push(root);
  gitIn(root, "init", "--quiet", "-b", "main");
  mkdirSync(join(root, dirname(REPORT)), { recursive: true });
  writeFileSync(join(root, REPORT), REPORT_BEFORE);
  writeFileSync(join(root, "old-name.txt"), "a file that is renamed on the branch, long enough to be detected as a rename\n".repeat(5));
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "--quiet", "-m", "base");
  const base = gitIn(root, "rev-parse", "HEAD").trim();
  gitIn(root, "checkout", "--quiet", "-b", "feature");
  mkdirSync(join(root, "aaa"), { recursive: true });
  for (let index = 0; index < fillerFiles; index += 1) {
    writeFileSync(join(root, "aaa", `file-${String(index).padStart(4, "0")}.txt`), "x\n");
  }
  writeFileSync(join(root, REPORT), reportAfter);
  for (const [path, contents] of Object.entries(sourceFiles)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  if (renamed) {
    gitIn(root, "mv", "old-name.txt", "new-name.txt");
  }
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "--quiet", "-m", "head");
  const head = gitIn(root, "rev-parse", "HEAD").trim();
  return {
    git: (...args) => gitIn(root, ...args),
    gh: (...args) => {
      if (args[0] === "pr" && args[1] === "view") {
        // Models `gh`: `files` is capped at 100, `changedFiles` is the true count.
        return JSON.stringify({
          number: 1,
          title: "t",
          body: "",
          headRefOid: head,
          baseRefOid: base,
          changedFiles: ghChangedFiles ?? fillerFiles + 1,
        });
      }
      throw new Error(`unexpected gh call: ${args.join(" ")}`);
    },
  };
}

describe("gatherMaterial", () => {
  const AFTER = `${REPORT_BEFORE}\n// @public\nexport interface Other {\n}\n`;

  // Regression for #166: `gh pr view --json files` lists only the first 100.
  it("finds a report that sits past the first 100 changed files (#166)", () => {
    const material = gatherMaterial(pullRequestWith(150, AFTER), 1);
    expect(material).toBeDefined();
    expect(material?.changes.map((change) => change.report)).toEqual([REPORT]);
  });

  // Regression for #166: `gh pr diff` fails with HTTP 406 above 300 files.
  it("finds a report in a pull request of more than 300 changed files (#166)", () => {
    const material = gatherMaterial(pullRequestWith(350, AFTER), 1);
    expect(material?.changes.map((change) => change.report)).toEqual([REPORT]);
    expect(material?.reportDiff).toContain("+export interface Other");
  });

  it("reports nothing to review only when no changed file is an API report", () => {
    const tools = pullRequestWith(3, REPORT_BEFORE, 3);
    // The report is unchanged, so only the 3 filler files differ.
    expect(gatherMaterial(tools, 1)).toBeUndefined();
  });

  // GitHub counts a rename as one changed file; the completeness check must too.
  it("does not mistake a rename's two paths for extra files", () => {
    const material = gatherMaterial(pullRequestWith(2, AFTER, 4, true), 1);
    expect(material?.changes.map((change) => change.report)).toEqual([REPORT]);
  });

  // Copilot review on #177: the count must not depend on a machine's `diff.renames` setting.
  it("counts a rename once even when the clone sets diff.renames=false", () => {
    const tools = pullRequestWith(2, AFTER, 4, true);
    tools.git("config", "diff.renames", "false");
    expect(gatherMaterial(tools, 1)?.changes.map((change) => change.report)).toEqual([REPORT]);
  });

  // Regression: `Source` is declared in an internal file listed before the public
  // one; the material showed the internal doc instead of what the package exports.
  it("shows the TSDoc of the declaration the package entry exports, not a same-named internal one", () => {
    const tools = pullRequestWith(0, `${REPORT_BEFORE}\n// @public\nexport interface Source<Data> {\n}\n`, 4, false, {
      "packages/core/src/index.ts": 'export type { Source } from "./types.js";\n',
      "packages/core/src/source-client.ts": "/** INTERNAL doc. */\nexport interface Source<Data> {\n}\n",
      "packages/core/src/types.ts": "/** PUBLIC doc. */\nexport interface Source<Data> {\n}\n",
    });
    const source = gatherMaterial(tools, 1)?.sources.get("Source");
    expect(source?.file).toBe("packages/core/src/types.ts");
    expect(source?.tsdoc).toBe("/** PUBLIC doc. */");
  });

  it("fails loudly rather than report nothing when the file list is incomplete", () => {
    const tools = pullRequestWith(3, AFTER, 500);
    expect(() => gatherMaterial(tools, 1)).toThrow(/incomplete list/);
  });
});
