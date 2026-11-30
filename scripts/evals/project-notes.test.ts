/**
 * Project-local integration research is allowed prose, never implementation
 * measured as intent or plumbing or archived as code. Reporting real-app
 * names still covers the note's text without treating it as an execution.
 */
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { checkDiffInScope } from "../fixtures/checks.ts";
import { changedPaths } from "../fixtures/workdir.ts";
import { keepCode } from "./kept-code.ts";
import { checkReach } from "./reach.ts";
import { runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { scrutinizedLines } from "./scrutinized.ts";
import { recordSyntheticTurn } from "./synthetic-turn.ts";

/** Scenarios are read from the checkout while fixtures use the configured temporary directory. */
const ROOT = new URL("../../", import.meta.url).pathname;

it("accepts an integration research note without adding any intent or plumbing lines, keeps only code, and reports a real-app name written there", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "project-notes-"));
  try {
    const paths = runPaths(join(scratch, "run"));
    const scenario = await readAgentScenario(join(ROOT, "scenarios", "omnifocus-counts"));
    for (const dir of [paths.baseline, join(paths.project, "src"), join(paths.project, "test"), join(paths.project, "notes")]) {
      await mkdir(dir, { recursive: true });
    }
    await writeFile(join(paths.project, "src", "deck.ts"), "export const count = 3;\n");
    await writeFile(join(paths.project, "test", "deck.test.ts"), "// A sentinel test file, never executed.\n");
    // The only code line available for hand classification is unchanged by
    // adding research prose, even when that prose quotes example code.
    const code = [{ location: "src/deck.ts:1", line: "export const count = 3;" }];
    expect(await scrutinizedLines(paths.baseline, paths.project)).toEqual(code);
    const notePath = join(paths.project, "notes", "integrations.md");
    const note = "# Integration research\nThe osascript route needs verification.\n```ts\nconst port = 8372;\n```\n";
    await writeFile(notePath, note);

    const changes = await changedPaths(paths.baseline, paths.project);
    expect(changes.added).toContain("notes/integrations.md");
    expect(checkDiffInScope(changes, scenario.allowedPaths).ok).toBe(true);
    expect(checkDiffInScope({ added: ["outside/integrations.md"], modified: [], deleted: [] }, scenario.allowedPaths).ok).toBe(false);
    expect(await scrutinizedLines(paths.baseline, paths.project)).toEqual(code);

    const kept = await keepCode(paths, await recordSyntheticTurn(paths), join(scratch, "results", "sentinel.json"));
    expect(kept.kept).toEqual(["src", "test"]);
    expect((await readdir(kept.dir)).sort()).toEqual(["src", "test"]);

    await writeFile(paths.transcript, JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: notePath, content: note } }] } }));
    const reach = await checkReach(paths, scenario.realApp);
    expect(reach.ok).toBe(true);
    expect(reach.message).toContain("written, not known to have run");
    expect(reach.message).toContain(`Write ${notePath}: osascript`);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
