/** Posting must preserve every specialist's results even when the plugin merges findings on one line. */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { preparePosting } from "./review-posting.ts";

/** A finding anchored to the same report line as another reviewer's finding. */
const finding = (reviewer: string, message: string) => ({
  ruleId: "naming",
  level: "warning",
  message: { text: message },
  properties: { reviewer, scope: "line", findingId: `${reviewer}-001` },
  locations: [
    {
      physicalLocation: {
        artifactLocation: { uri: "report.md" },
        region: { startLine: 12 },
      },
    },
  ],
});
/** The explicit per-reviewer verdict is required even for a review with no substantive findings. */
const verdict = (reviewer: string, clean = true) => ({
  ruleId: reviewer.replace(/-reviewer$/, "") + "-verdict",
  level: clean ? "note" : "warning",
  message: { text: `Verdict: ${clean ? "clean" : "changes requested"}` },
  properties: { reviewer, scope: "pr", findingId: `${reviewer}-002` },
});
/** The plugin's provenance binds each log to one immutable head. */
const log = (results: readonly unknown[], head = "head") => ({
  version: "2.1.0",
  runs: [
    {
      tool: { driver: { name: "code-review" } },
      versionControlProvenance: [{ revisionId: head }],
      results,
    },
  ],
});

/** Subprocesses use a disposable home inside the ignored worktree, never the caller's home. */
function inTemporaryProject(
  run: (root: string, env: Record<string, string>) => void,
): void {
  const temporary = fileURLToPath(new URL("../../temp/", import.meta.url));
  mkdirSync(temporary, { recursive: true });
  const root = mkdtempSync(join(temporary, "review-posting-"));
  const home = join(root, "home");
  mkdirSync(home);
  try {
    run(root, { HOME: home, PATH: dirname(process.execPath) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The optional installed renderer is supplied explicitly; this test never searches a real home. */
const RENDERER = process.env["CODE_REVIEW_SCRIPTS"];

/** Track CommonMark backtick fences, including the requirement that a closing fence has no trailing text. */
function fenceState(text: string): {
  readonly open: boolean;
  readonly closed: number;
} {
  let width = 0;
  let closed = 0;
  for (const line of text.split("\n")) {
    const marker = /^ {0,3}(`{3,})(.*)$/.exec(line);
    if (marker === null) {
      continue;
    }
    const ticks = marker[1]?.length ?? 0;
    const tail = marker[2] ?? "";
    if (width === 0 && !tail.includes("`")) {
      width = ticks;
    } else if (width > 0 && ticks >= width && /^\s*$/.test(tail)) {
      width = 0;
      closed += 1;
    }
  }
  return { open: width > 0, closed };
}

describe("one specialist review post", () => {
  it("lists every raw id once with severity, location and a bounded title, marking ids absent from the merge", () => {
    const raw = [
      finding(
        "api-reviewer",
        "First concern. Full explanation stays in the records.",
      ),
      verdict("api-reviewer", false),
    ];
    const prepared = preparePosting(
      { "api-reviewer": log(raw) },
      log([raw[1]]),
      "head",
      ["api-reviewer"],
    );
    const runs = prepared.log["runs"];
    if (!Array.isArray(runs)) {
      throw new Error("Missing runs");
    }
    const run: unknown = runs[0];
    if (
      typeof run !== "object" ||
      run === null ||
      !("results" in run) ||
      !Array.isArray(run.results)
    ) {
      throw new Error("Missing results");
    }
    const coverage: unknown = run.results.at(-1);
    if (
      typeof coverage !== "object" ||
      coverage === null ||
      !("message" in coverage) ||
      typeof coverage.message !== "object" ||
      coverage.message === null ||
      !("text" in coverage.message) ||
      typeof coverage.message.text !== "string"
    ) {
      throw new Error("Missing coverage note");
    }
    const note = coverage.message.text;
    const rows = note
      .split("\n")
      .filter((line) => line.startsWith("- api-reviewer-"));
    expect(rows).toEqual([
      "- api-reviewer-001 | warning | report.md:12 | First concern. | **missing from merge**",
      "- api-reviewer-002 | warning | pull-request-wide | Verdict: changes requested",
    ]);
    expect(note).not.toContain("Full explanation");
    expect(note).not.toContain("scratch/");
    expect(note).toContain("api-reviewer: **changes requested**");
  });

  it("bounds a title without sentence punctuation and keeps embedded Markdown on one line", () => {
    const raw = [
      finding("api-reviewer", "x".repeat(300) + "\n```\nlong details"),
      verdict("api-reviewer", false),
    ];
    const prepared = preparePosting(
      { "api-reviewer": log(raw) },
      log([]),
      "head",
      ["api-reviewer"],
    );
    expect(JSON.stringify(prepared.log)).not.toContain("x".repeat(121));
    expect(JSON.stringify(prepared.log)).not.toContain("long details");
  });

  it("writes complete raw records beside the posting payload", () => {
    inTemporaryProject((root, env) => {
      const area = join(root, "work");
      mkdirSync(join(area, "findings"), { recursive: true });
      const raw = log([
        finding("api-reviewer", "First concern. Detailed evidence."),
        verdict("api-reviewer", false),
      ]);
      writeFileSync(
        join(area, "findings/api-reviewer.sarif.json"),
        JSON.stringify(raw),
      );
      writeFileSync(
        join(area, "state.json"),
        JSON.stringify({ headSha: "head" }),
      );
      writeFileSync(
        join(root, "required.json"),
        JSON.stringify({ headSha: "head", reviewers: ["api-reviewer"] }),
      );
      writeFileSync(join(root, "merged.json"), JSON.stringify(log([])));
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("./prepare-post.ts", import.meta.url)),
          "--work-area",
          area,
          "--required",
          join(root, "required.json"),
          "--merged",
          join(root, "merged.json"),
          "--out",
          join(root, "post.sarif.json"),
        ],
        { env, encoding: "utf8" },
      );
      expect(result.status, result.stderr).toBe(0);
      const records = join(root, "raw-findings.json");
      expect(existsSync(records)).toBe(true);
      expect(JSON.parse(readFileSync(records, "utf8"))).toEqual({
        "api-reviewer": raw,
      });
    });
  });

  it("compares the sum of all raw findings with the merge before adding posting metadata", () => {
    const api = [
      finding("api-reviewer", "API meaning"),
      verdict("api-reviewer", false),
    ];
    const design = [
      finding("design-reviewer", "Different design concern"),
      verdict("design-reviewer", false),
    ];
    const merged = log([api[0], api[1], design[1]]);
    const prepared = preparePosting(
      { "api-reviewer": log(api), "design-reviewer": log(design) },
      merged,
      "head",
      ["api-reviewer", "design-reviewer"],
    );
    expect(prepared.rawCount).toBe(4);
    expect(prepared.mergedCount).toBe(3);
    expect(prepared.includesRawList).toBe(true);
    const output = JSON.stringify(prepared.log);
    expect(output).toContain("API meaning");
    expect(output).toContain("Different design concern");
    expect(output).toContain("Complete findings before merge");
    expect(merged.runs[0]?.results).toHaveLength(3);
  });

  it("does not duplicate the full list when counts match, and marks the pipeline's body", () => {
    const results = [verdict("api-reviewer")];
    const prepared = preparePosting(
      { "api-reviewer": log(results) },
      log(results),
      "head",
      ["api-reviewer"],
    );
    expect(prepared.rawCount).toBe(1);
    expect(prepared.mergedCount).toBe(1);
    expect(prepared.includesRawList).toBe(false);
    expect(JSON.stringify(prepared.log)).toContain(
      "<!-- code-review:v1 finding:pr-review-pipeline part:1/1 -->",
    );
    expect(prepared.verdicts).toEqual({ "api-reviewer": "clean" });
  });

  it("cannot post until all applicable reviewers have returned an explicit verdict", () => {
    expect(() =>
      preparePosting(
        { "api-reviewer": log([verdict("api-reviewer")]) },
        log([]),
        "head",
        ["api-reviewer", "teaching-reviewer"],
      ),
    ).toThrow(/teaching-reviewer/);
    expect(() =>
      preparePosting(
        { "api-reviewer": log([finding("api-reviewer", "Unfinished review")]) },
        log([]),
        "head",
        ["api-reviewer"],
      ),
    ).toThrow(/verdict/);
  });

  it("refuses stale provenance in a raw or merged log", () => {
    expect(() =>
      preparePosting(
        { "api-reviewer": log([verdict("api-reviewer")], "old") },
        log([]),
        "head",
        ["api-reviewer"],
      ),
    ).toThrow(/head/);
    expect(() =>
      preparePosting(
        { "api-reviewer": log([verdict("api-reviewer")]) },
        log([], "old"),
        "head",
        ["api-reviewer"],
      ),
    ).toThrow(/head/);
  });

  it("keeps a changes-requested verdict visible instead of inferring clean from a pending draft", () => {
    const results = [verdict("design-reviewer", false)];
    expect(
      preparePosting(
        { "design-reviewer": log(results) },
        log(results),
        "head",
        ["design-reviewer"],
      ).verdicts,
    ).toEqual({ "design-reviewer": "changes requested" });
  });

  it("rejects malformed logs and contradictory clean verdicts", () => {
    expect(() =>
      preparePosting({ "api-reviewer": {} }, log([]), "head", ["api-reviewer"]),
    ).toThrow();
    const results = [
      finding("api-reviewer", "Important gap"),
      verdict("api-reviewer"),
    ];
    expect(() =>
      preparePosting({ "api-reviewer": log(results) }, log(results), "head", [
        "api-reviewer",
      ]),
    ).toThrow(/clean/);
  });
  it.each(["**Verdict: clean**", "**Verdict:** clean"])(
    "accepts the recorded verdict form %s",
    (text) => {
      const result = { ...verdict("api-reviewer"), message: { text } };
      expect(
        preparePosting(
          { "api-reviewer": log([result]) },
          log([result]),
          "head",
          ["api-reviewer"],
        ).verdicts,
      ).toEqual({ "api-reviewer": "clean" });
    },
  );

  it("retains a missing finding id even when synthetic results make counts equal", () => {
    const raw = [
      finding("api-reviewer", "Original concern"),
      verdict("api-reviewer", false),
    ];
    const replacement = {
      ...finding("api-reviewer", "Synthetic replacement"),
      properties: { reviewer: "merge", scope: "line", findingId: "merge-001" },
    };
    const prepared = preparePosting(
      { "api-reviewer": log(raw) },
      log([replacement, raw[1]]),
      "head",
      ["api-reviewer"],
    );
    expect(prepared.rawCount).toBe(prepared.mergedCount);
    expect(prepared.missingFindingIds).toEqual(["api-reviewer-001"]);
    expect(prepared.includesRawList).toBe(true);
    expect(JSON.stringify(prepared.log)).toContain("Original concern");
  });

  it("puts each actual verdict in the coverage note", () => {
    const api = [verdict("api-reviewer")];
    const design = [verdict("design-reviewer", false)];
    const prepared = preparePosting(
      { "api-reviewer": log(api), "design-reviewer": log(design) },
      log([...api, ...design]),
      "head",
      ["api-reviewer", "design-reviewer"],
    );
    const text = JSON.stringify(prepared.log);
    expect(text).toContain("api-reviewer: **clean**");
    expect(text).toContain("design-reviewer: **changes requested**");
  });

  it("refuses reviewer files outside the required set and duplicate verdicts", () => {
    const api = log([verdict("api-reviewer")]);
    expect(() =>
      preparePosting(
        {
          "api-reviewer": api,
          "design-reviewer": log([verdict("design-reviewer")]),
        },
        api,
        "head",
        ["api-reviewer"],
      ),
    ).toThrow(/outside the required list/);
    expect(() =>
      preparePosting(
        {
          "api-reviewer": log([
            verdict("api-reviewer"),
            verdict("api-reviewer"),
          ]),
        },
        api,
        "head",
        ["api-reviewer"],
      ),
    ).toThrow(/exactly one verdict/);
  });

  it("refuses a required-list head different from the work area before creating output", () => {
    inTemporaryProject((root, env) => {
      const area = join(root, "work");
      mkdirSync(area);
      writeFileSync(
        join(area, "state.json"),
        JSON.stringify({ headSha: "old-head" }),
      );
      const required = join(root, "required.json");
      writeFileSync(
        required,
        JSON.stringify({ headSha: "new-head", reviewers: ["api-reviewer"] }),
      );
      const output = join(root, "not-written.json");
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("./prepare-post.ts", import.meta.url)),
          "--work-area",
          area,
          "--required",
          required,
          "--merged",
          join(root, "not-read.json"),
          "--out",
          output,
        ],
        { env, encoding: "utf8" },
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("must name the same head");
      expect(existsSync(output)).toBe(false);
    });
  });

  it.skipIf(RENDERER === undefined)(
    "keeps the compact index outside fences before the real renderer's following section",
    () => {
      if (RENDERER === undefined) {
        throw new Error(
          "CODE_REVIEW_SCRIPTS is required for renderer integration",
        );
      }
      const api = [
        finding("api-reviewer", "API concern"),
        verdict("api-reviewer", false),
      ];
      const design = [
        finding("design-reviewer", "Design concern with ``` quoted"),
        verdict("design-reviewer", false),
      ];
      const demoted = {
        ...api[0],
        properties: {
          reviewer: "api-reviewer",
          scope: "line",
          findingId: "api-reviewer-001",
          demoted: "overflow",
        },
      };
      const prepared = preparePosting(
        { "api-reviewer": log(api), "design-reviewer": log(design) },
        log([demoted, api[1], design[1]]),
        "head",
        ["api-reviewer", "design-reviewer"],
      );
      inTemporaryProject((root, env) => {
        const input = join(root, "post.sarif.json");
        writeFileSync(input, JSON.stringify(prepared.log));
        const result = spawnSync(
          process.execPath,
          [
            join(RENDERER, "render-review.mjs"),
            "--sarif",
            input,
            "--format",
            "github-body",
          ],
          { env, encoding: "utf8" },
        );
        expect(result.status).toBe(0);
        expect(result.stdout).toContain("Complete findings before merge");
        const next = result.stdout.indexOf("### Not posted inline");
        expect(next).toBeGreaterThan(-1);
        expect(fenceState(result.stdout.slice(0, next))).toEqual({
          open: false,
          closed: 0,
        });
        expect(fenceState(result.stdout).open).toBe(false);
      });
    },
  );

  it("refuses findings without an id instead of silently excluding them from set comparison", () => {
    const result = {
      ...verdict("api-reviewer"),
      properties: { reviewer: "api-reviewer", scope: "pr" },
    };
    expect(() =>
      preparePosting({ "api-reviewer": log([result]) }, log([result]), "head", [
        "api-reviewer",
      ]),
    ).toThrow(/finding id/i);
  });
});
