/** API review shares capture and posting with the other specialist reviews, without changing its review criteria. */
import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

const SKILL = new URL(
  "../../.claude/skills/api-review/SKILL.md",
  import.meta.url,
);
const POSTING = new URL("../../docs/review-posting.md", import.meta.url);

describe("the API review's shared capture and posting", () => {
  it("uses the PR-wide work area and the common posting procedure", async () => {
    const text = await readFile(SKILL, "utf8");
    expect(text).toContain("scratch/pr-review/pr-<n>/work");
    expect(text).toContain("docs/review-posting.md");
    expect(text).not.toContain("rm -rf scratch/api-review");
    expect(text).not.toContain("review-init.mjs");
    expect(text).not.toContain("post-review.mjs");
  });

  it("skips a completed same-head API log instead of dispatching a duplicate verdict", async () => {
    const text = await readFile(SKILL, "utf8");
    const dispatch =
      text.split("## 4.")[1]?.split("## 5.")[0]?.replace(/\s+/g, " ") ?? "";
    expect(dispatch).toContain("same-head");
    expect(dispatch).toContain("exactly one verdict");
    expect(dispatch).toContain("api-verdict");
    expect(dispatch).toContain("skip that reviewer");
    expect(dispatch).toContain("more than one verdict");
  });

  it("clears only once for a new head, before the first reviewer records", async () => {
    const text = await readFile(POSTING, "utf8");
    const clear = text.indexOf('rm -rf "$AREA"');
    expect(clear).toBeGreaterThan(text.indexOf(".headSha"));
    expect(text.indexOf("review-init.mjs")).toBeGreaterThan(clear);
    expect([...text.matchAll(/rm -rf/g)]).toHaveLength(1);
    expect(text).toContain(
      'if [ ! -f "$AREA/state.json" ] || [ "$(jq -r .headSha "$AREA/state.json")" != "$HEAD_SHA" ]; then',
    );
    expect(text).toContain("reuse");
    expect(text).toContain("same head");
  });
  it("refuses an unset head and an orphaned work area before deletion", async () => {
    const text = await readFile(POSTING, "utf8");
    const block =
      [...text.matchAll(/```bash\n([\s\S]*?)```/g)]
        .map((match) => match[1] ?? "")
        .find((value) => value.includes('rm -rf "$AREA"')) ?? "";
    expect(block).toContain("set -eu");
    expect(block.indexOf(': "${HEAD_SHA:?')).toBeGreaterThan(-1);
    const orphan = 'if [ -e "$AREA" ] && [ ! -f "$AREA/state.json" ]; then';
    expect(block).toContain(orphan);
    expect(block.indexOf(orphan)).toBeLessThan(block.indexOf('rm -rf "$AREA"'));
    expect(
      block.slice(
        block.indexOf(orphan),
        block.indexOf('if [ -f "$AREA/state.json"'),
      ),
    ).toContain("exit 1");
  });
});
