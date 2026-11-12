/**
 * Review instructions must preserve a fresh work area, executable evidence and
 * posting boundaries. These checks inspect the commands and finding examples
 * a runner will follow and execute the body comparison with offline fixtures;
 * they never start a reviewer or contact the host.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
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

describe("teaching/design review instructions", () => {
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
