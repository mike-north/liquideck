/**
 * Review instructions must preserve a fresh work area, executable evidence and
 * posting boundaries. These checks inspect the commands and finding examples
 * a runner will follow and execute posting guards with offline fixtures;
 * they never start a reviewer or contact the host.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/** The instructions under test, read from this checkout rather than copied fixtures. */
const SKILL = new URL(
  "../../.claude/skills/teaching-design-review/SKILL.md",
  import.meta.url,
);

/** Commands in fenced shell blocks, in the order a runner encounters them. */
function commands(text: string): string[] {
  return [...text.matchAll(/```bash\n([\s\S]*?)```/g)].flatMap((match) =>
    (match[1] ?? "").split("\n").map((line) => line.trim()),
  );
}

/**
 * Execute a complete documented guard with disposable receipts and a private home.
 * The optional poster stand-in models only its stdout/exit contract; it cannot
 * contact GitHub or load the installed plugin.
 */
async function runPostingGuard(
  contains: string,
  files: Readonly<Record<string, string>>,
  poster?: { readonly status: number; readonly output: string },
) {
  const text = await readFile(
    new URL("../../docs/review-posting.md", import.meta.url),
    "utf8",
  );
  const script = [...text.matchAll(/```bash\n([\s\S]*?)```/g)]
    .map((match) => match[1] ?? "")
    .find((block) => block.includes(contains));
  if (script === undefined) {
    throw new Error(`Missing documented guard: ${contains}`);
  }
  const temporary = fileURLToPath(new URL("../../temp/", import.meta.url));
  mkdirSync(temporary, { recursive: true });
  const root = mkdtempSync(join(temporary, "review-guard-"));
  try {
    const home = join(root, "home");
    const bin = join(root, "bin");
    const area = join(root, "scratch/pr-review/pr-1");
    mkdirSync(home);
    mkdirSync(bin);
    mkdirSync(area, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(area, name), content);
    }
    if (poster !== undefined) {
      writeFileSync(
        join(bin, "node"),
        '#!/bin/sh\nprintf "%s" "$POSTER_OUTPUT"\nexit "$POSTER_STATUS"\n',
        { mode: 0o755 },
      );
    }
    return spawnSync(
      "/bin/bash",
      ["-c", `${script.replaceAll("<n>", "1")}\nprintf '%s\\n' READY_TO_POST`],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          HOME: home,
          PATH: `${bin}:${process.env["PATH"] ?? ""}`,
          SCRIPTS: bin,
          POSTER_STATUS: String(poster?.status ?? 0),
          POSTER_OUTPUT: poster?.output ?? "",
        },
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** A specialist summary includes the PR-wide note as well as the shared ownership marker. */
const specialistBody =
  "<!-- code-review:v1 finding:pr-review-pipeline part:1/1 -->\nSummary";

/** Match the porcelain review shape without treating the current head as the saved draft's head. */
function pendingFixture(body: string | null = specialistBody): string {
  return JSON.stringify({
    headRefOid: "b".repeat(40),
    reviews: [{ id: "PRR_saved", state: "PENDING", body }],
  });
}

describe("teaching/design review instructions", () => {
  it("requires a payload length check after the dry run and before the live poster", async () => {
    const text = await readFile(
      new URL("../../docs/review-posting.md", import.meta.url),
      "utf8",
    );
    const dry = text.indexOf("DRY_RUN_EXIT=0");
    const check = text.indexOf(
      "node scripts/teaching-design-review/check-post-length.ts --plan",
      dry,
    );
    const live = text.indexOf("> scratch/pr-review/pr-<n>/posted.json", dry);
    expect(check).toBeGreaterThan(dry);
    expect(check).toBeLessThan(live);
    expect(text).not.toContain("if the host refuses its size");
  });
  it("joins the PR-wide area without clearing or posting another reviewer's findings", async () => {
    const text = await readFile(SKILL, "utf8");
    expect(text).toContain("scratch/pr-review/pr-<n>/work");
    expect(text).toContain("docs/review-posting.md");
    expect(commands(text).some((line) => /\brm\b/.test(line))).toBe(false);
    expect(text).not.toContain("post-review.mjs");
  });

  it("gives the runner the three commands that produce teaching check evidence", async () => {
    const lines = commands(await readFile(SKILL, "utf8"));
    const build = lines.findIndex((line) =>
      line.startsWith('HOME="$CHECK_HOME" pnpm run build >'),
    );
    const structural = lines.findIndex((line) =>
      line.startsWith('HOME="$CHECK_HOME" pnpm run check:deck-kit >'),
    );
    const examples = lines.findIndex((line) =>
      line.startsWith(
        'HOME="$CHECK_HOME" pnpm exec vitest run --project deck-kit-examples >',
      ),
    );
    expect(build).toBeGreaterThan(-1);
    expect(structural).toBeGreaterThan(build);
    expect(examples).toBeGreaterThan(structural);
  });

  it("compares raw and merged counts before one post, and preserves foreign drafts", async () => {
    const text = await readFile(
      new URL("../../docs/review-posting.md", import.meta.url),
      "utf8",
    );
    const lines = commands(text);
    const compare = lines.findIndex((line) => line.includes("prepare-post.ts"));
    const post = lines.findIndex(
      (line) => line.includes("post-review.mjs") && !line.includes("--dry-run"),
    );
    expect(compare).toBeGreaterThan(-1);
    expect(post).toBeGreaterThan(compare);
    expect(text).toContain("rawCount");
    expect(text).toContain("mergedCount");
    expect(text.replace(/\s+/g, " ")).toContain(
      "foreign pending review stops the post",
    );
    expect(text).toContain(
      "gh pr view <n> --repo mike-north/liquideck --json headRefOid,reviews",
    );
    expect(lines.some((line) => /\bgh api\b/.test(line))).toBe(false);
  });

  it("uses the normal poster ownership gate without an override", async () => {
    const text = await readFile(
      new URL("../../docs/review-posting.md", import.meta.url),
      "utf8",
    );
    expect(text).toContain("isPendingReviewFullyOurs");
    expect(text).toContain("exit 6");
    expect(
      commands(text).some((line) => line.includes("--force-recreate")),
    ).toBe(false);
  });

  it("continues from dry-run demotions to the normal post", async () => {
    const text = await readFile(
      new URL("../../docs/review-posting.md", import.meta.url),
      "utf8",
    );
    const prose = text.replace(/\s+/g, " ");
    expect(prose).toContain(
      "On dry-run exit 3, read the plan's `demotions`, note them and continue to the live post",
    );
    expect(text).toContain("DRY_RUN_EXIT=$?");
    expect(text).toContain("0|3)");
    expect(prose).not.toContain(
      "For exit 3 preserve the invalid-anchor evidence and report a posting error",
    );
  });

  it.each([
    ["wrong review", "PRR_other", "a".repeat(40)],
    ["short SHA", "PRR_saved", "abc123"],
    ["uppercase SHA", "PRR_saved", "A".repeat(40)],
    ["nonhex SHA", "PRR_saved", "g".repeat(40)],
    ["SHA with trailing newline", "PRR_saved", "a".repeat(40) + "\n"],
    ["nonstring SHA", "PRR_saved", 123],
  ])(
    "the receipt guard stops a %s before posting",
    async (_name, reviewId, headSha) => {
      const result = await runPostingGuard("<<'COMPARE_BODY'", {
        "pending.json": pendingFixture(),
        "last-successful-post.json": JSON.stringify({
          reviewId,
          headSha,
          body: specialistBody,
        }),
      });
      expect(result.status).not.toBe(0);
      expect(result.stdout).not.toContain("READY_TO_POST");
      expect(result.stderr).toMatch(/receipt/i);
    },
  );

  it.each([
    ["unmarked draft", "Human review"],
    ["null body", null],
  ])("identifies a foreign pending review (%s)", async (_name, body) => {
    const result = await runPostingGuard("<<'COMPARE_BODY'", {
      "pending.json": pendingFixture(body),
    });
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain("READY_TO_POST");
    expect(result.stderr).toMatch(/foreign pending review/i);
    expect(result.stderr).not.toMatch(/pending code-review draft/i);
  });

  it("identifies a missing saved receipt before comparing summaries", async () => {
    const result = await runPostingGuard("<<'COMPARE_BODY'", {
      "pending.json": pendingFixture(),
    });
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain("READY_TO_POST");
    expect(result.stderr).toMatch(/missing saved receipt/i);
    expect(result.stderr).not.toContain("Could not open");
  });

  // Control: a matching receipt remains valid when the draft belongs to an earlier head.
  it("accepts a matching receipt from the draft's previous head", async () => {
    const result = await runPostingGuard("<<'COMPARE_BODY'", {
      "pending.json": pendingFixture(),
      "last-successful-post.json": JSON.stringify({
        reviewId: "PRR_saved",
        headSha: "a".repeat(40),
        body: specialistBody,
      }),
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("READY_TO_POST");
  });

  it.each([false, true])(
    "identifies a pending code-review draft before comparing summaries (receipt: %s)",
    async (hasReceipt) => {
      const files: Record<string, string> = {
        "pending.json": pendingFixture(
          "<!-- code-review:v1 finding:code-001 part:1/1 -->\nCode review",
        ),
      };
      if (hasReceipt) {
        files["last-successful-post.json"] = JSON.stringify({
          reviewId: "PRR_saved",
          headSha: "a".repeat(40),
          body: specialistBody,
        });
      }
      const result = await runPostingGuard("<<'COMPARE_BODY'", files);
      expect(result.status).not.toBe(0);
      expect(result.stdout).not.toContain("READY_TO_POST");
      expect(result.stderr).toMatch(/pending code-review draft/i);
      expect(result.stderr).not.toContain("Pending summary changed");
    },
  );

  it.each([
    ["validation error", 3, ""],
    ["missing plan fields", 3, "{}"],
    ["live report", 3, '{"mode":"batch","demotions":[]}'],
    ["nonarray demotions", 3, '{"mode":"dry-run","demotions":{}}'],
    ["malformed JSON", 3, "not JSON"],
    ["empty success", 0, ""],
    [
      "multiple plans",
      3,
      '{"mode":"dry-run","demotions":[]}\n{"mode":"dry-run","demotions":[]}',
    ],
  ])("the dry-run guard stops %s", async (_name, status, output) => {
    const result = await runPostingGuard(
      "DRY_RUN_EXIT=0",
      {},
      { status, output },
    );
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain("READY_TO_POST");
    expect(result.stderr).toMatch(/dry-run plan/i);
  });

  // Controls: valid plans continue at exit 0 and exit 3 with demotions.
  it.each([0, 3])(
    "continues from a valid dry-run plan with exit %s",
    async (status) => {
      const result = await runPostingGuard(
        "DRY_RUN_EXIT=0",
        {},
        {
          status,
          output: JSON.stringify({
            mode: "dry-run",
            demotions:
              status === 3
                ? [{ findingId: "api-001", reason: "unchanged line" }]
                : [],
          }),
        },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain("READY_TO_POST");
      if (status === 3) {
        expect(result.stdout).toContain("unchanged line");
      }
    },
  );

  it("explains how code review shares the pending draft and replaces a specialist summary", async () => {
    const text = (
      await readFile(
        new URL("../../docs/review-posting.md", import.meta.url),
        "utf8",
      )
    ).replace(/\s+/g, " ");
    expect(text).toMatch(/one pending review per user/i);
    expect(text).toMatch(
      /code review's own poster replaces.*without.*summary check/i,
    );
  });

  it("skips completed same-head teaching and design reviewers before dispatch", async () => {
    const text = await readFile(SKILL, "utf8");
    const dispatch =
      text.split("## 4.")[1]?.split("## 5.")[0]?.replace(/\s+/g, " ") ?? "";
    expect(dispatch).toContain("exactly one verdict");
    expect(dispatch).toContain("skip that reviewer");
    expect(dispatch).toContain("same-head");
    expect(dispatch).toContain("teaching-verdict");
    expect(dispatch).toContain("design-verdict");
    expect(dispatch).toContain("more than one verdict");
  });

  it("archives the complete blocked PR area with posting files before later initialization", async () => {
    const text = await readFile(
      new URL("../../docs/review-posting.md", import.meta.url),
      "utf8",
    );
    const archive =
      text.split("### Archive a blocked post")[1]?.split("## ")[0] ?? "";
    expect(archive).toContain("exit 6");
    expect(archive.replace(/\s+/g, " ")).toContain(
      "before any later initialization",
    );
    expect(archive).toContain("${BLOCKED_HEAD}");
    expect(archive).toContain('mv "$PR_AREA" "$ARCHIVE/review"');
    expect(archive).toContain("posting files");
    expect(archive).not.toContain("rm -rf");
  });

  it("requires a distinct job for each added concept and a described test for every lifecycle event", async () => {
    const text = (
      await readFile(
        new URL("../../.claude/agents/design-reviewer.md", import.meta.url),
        "utf8",
      )
    ).replace(/\s+/g, " ");
    expect(text).toContain(
      "without a distinct job is an **important** `design-model` finding",
    );
    expect(text).toContain(
      "Even when an event cannot matter, require a described test that demonstrates that claim",
    );
    expect(text).not.toContain("rather than a ritual test");
  });

  it.each(["review-posting", "process", "api-review"])(
    "%s explains summary protection and the inline-edit limit",
    async (name) => {
      const text = (
        await readFile(
          new URL(`../../docs/${name}.md`, import.meta.url),
          "utf8",
        )
      ).replace(/\s+/g, " ");
      expect(text).toContain(
        "inline comment that keeps the marker is not detected",
      );
      expect(text).toContain("change its summary in any way, or add a comment");
      expect(text).toContain("last successful post");
      expect(text).toContain("Any difference stops the post");
    },
  );

  it("saves the actual posted body per head only after a successful post", async () => {
    const text = await readFile(
      new URL("../../docs/review-posting.md", import.meta.url),
      "utf8",
    );
    expect(text).toContain("posted-${HEAD_SHA}.json");
    expect(text).toContain("last-successful-post.json");
    expect(text).toContain("pending-after-post.json");
    expect(text.replace(/\s+/g, " ")).toContain(
      "Save the posted body only after an entirely successful post",
    );
    const bodyCheck = text.indexOf("<<'COMPARE_BODY'");
    const live = text.indexOf('post-review.mjs" --sarif', bodyCheck);
    expect(bodyCheck).toBeGreaterThan(-1);
    expect(live).toBeGreaterThan(bodyCheck);
  });

  it.each([
    ["same body", "Summary\n", "Summary\n", 0],
    ["transport line endings", "First\nSecond\n", "First\r\nSecond\r\n", 0],
    ["summary edit", "Summary\n", "Edited summary\n", 1],
    ["space edit", "Summary\n", "Summary \n", 1],
    ["additional blank line", "Summary\n", "Summary\n\n", 1],
    ["missing saved body", undefined, "Summary\n", 1],
  ])(
    "the documented body comparison handles %s",
    async (_name, saved, pending, status) => {
      const text = await readFile(
        new URL("../../docs/review-posting.md", import.meta.url),
        "utf8",
      );
      const script = /<<'COMPARE_BODY'\n([\s\S]*?)\nCOMPARE_BODY/.exec(
        text,
      )?.[1];
      expect(script).toBeDefined();
      if (script === undefined) {
        return;
      }
      const root = mkdtempSync(join(tmpdir(), "review-body-"));
      try {
        const home = join(root, "home");
        mkdirSync(home);
        const savedPath = join(root, "saved.md");
        const pendingPath = join(root, "pending.md");
        if (saved !== undefined) {
          writeFileSync(savedPath, saved);
        }
        writeFileSync(pendingPath, pending);
        const result = spawnSync(
          process.execPath,
          ["--input-type=module", "-", savedPath, pendingPath],
          { input: script, encoding: "utf8", env: { HOME: home } },
        );
        expect(result.status).toBe(status);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("archives the whole interrupted area and reruns every required reviewer at the same head", async () => {
    const posting = await readFile(
      new URL("../../docs/review-posting.md", import.meta.url),
      "utf8",
    );
    const skill = await readFile(SKILL, "utf8");
    expect(posting).toContain('mv "$AREA" "$ARCHIVE/work"');
    expect(posting).toContain("every required reviewer again");
    expect(posting).toContain("fresh material");
    expect(skill).toContain("archive the whole partial area");
    expect(skill).toContain("every required reviewer again");
  });

  it("gates merging on current clean verdicts and CI, never on submitting a draft", async () => {
    const text = await readFile(
      new URL("../../docs/process.md", import.meta.url),
      "utf8",
    );
    const signoff =
      text
        .split("## Merging: the supervisor sign-off")[1]
        ?.split("## Release")[0] ?? "";
    expect(signoff).toContain("/api-review <n>");
    expect(signoff).toContain("/teaching-design-review <n>");
    expect(signoff).toContain("CI is green");
    expect(signoff).toContain("may remain pending at merge");
    expect(signoff).not.toMatch(/wait.*Mike|submitted or discarded by Mike/i);
  });

  it.each(["teaching-reviewer", "design-reviewer"])(
    "%s demonstrates file scope for an unchanged line and can verify its checkout",
    async (name) => {
      const text = await readFile(
        new URL(`../../.claude/agents/${name}.md`, import.meta.url),
        "utf8",
      );
      const examples: unknown[] = [...text.matchAll(/--json '([^']+)'/g)].map(
        (match) => {
          const value: unknown = JSON.parse(match[1] ?? "null");
          return value;
        },
      );
      const fileFinding = examples.find(
        (value) =>
          typeof value === "object" &&
          value !== null &&
          "scope" in value &&
          value.scope === "file",
      );
      expect(fileFinding).toMatchObject({ scope: "file" });
      const message =
        typeof fileFinding === "object" &&
        fileFinding !== null &&
        "message" in fileFinding
          ? fileFinding.message
          : undefined;
      expect(message).toMatch(/:27:/);
      expect(fileFinding).not.toHaveProperty("startLine");
      expect(fileFinding).not.toHaveProperty("endLine");
      expect(text).toContain("git status --porcelain");
      expect(text).toContain("git rev-parse HEAD");
    },
  );
});
