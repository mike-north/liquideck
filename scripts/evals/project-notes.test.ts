/**
 * Project-local integration research is allowed prose, never implementation
 * measured as intent or plumbing or archived as code. Reporting real-app
 * names still covers the note's text without treating it as an execution.
 * Scope also accounts for symbolic links, while intent-share analysis reads
 * the same regular-file changes it would see with the links absent.
 */
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { checkDiffInScope } from "../fixtures/checks.ts";
import type { ProjectRunner } from "../fixtures/project-runner.ts";
import { changedScopePaths } from "../fixtures/workdir.ts";
import { judgeProject } from "./judge.ts";
import { keepCode } from "./kept-code.ts";
import { checkReach } from "./reach.ts";
import { runPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { scrutinizedLines } from "./scrutinized.ts";
import { recordSyntheticTurn } from "./synthetic-turn.ts";

/** Scenarios are read from the checkout while fixtures use the configured temporary directory. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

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

    const changes = await changedScopePaths(paths.baseline, paths.project);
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

it("rejects code links outside eval scope and keeps them out of intent-share analysis", async () => {
  const temp = join(ROOT, "temp");
  await mkdir(temp, { recursive: true });
  const scratch = await mkdtemp(join(temp, "project-links-"));
  try {
    const paths = runPaths(join(scratch, "run"));
    const scenario = await readAgentScenario(join(ROOT, "scenarios", "omnifocus-counts"));
    await mkdir(join(paths.project, "src"), { recursive: true });
    await mkdir(paths.baseline, { recursive: true });
    await writeFile(join(paths.project, "src", "deck.ts"), "export const count = 3;\n");

    // The target lives outside both inventories and carries a line the
    // intent-share tool would report if it followed an added code link.
    const target = join(scratch, "target.ts");
    await writeFile(target, "export const outside = 7;\n");
    await symlink(target, join(paths.project, "added.ts"));
    await symlink("missing", join(paths.baseline, "retargeted.ts"));
    await symlink(target, join(paths.project, "retargeted.ts"));
    await writeFile(join(paths.baseline, "replaced.ts"), "export const old = 2;\n");
    await symlink(target, join(paths.project, "replaced.ts"));
    await symlink("missing", join(paths.baseline, "regular.ts"));
    await writeFile(join(paths.project, "regular.ts"), "export const regular = 5;\n");

    expect(await scrutinizedLines(paths.baseline, paths.project)).toEqual([
      { location: "regular.ts:1", line: "export const regular = 5;" },
      { location: "src/deck.ts:1", line: "export const count = 3;" },
    ]);

    // Run the production judge with inert tooling so only the scope and
    // intent-share paths above deal with the synthetic changes.
    const runner: ProjectRunner = {
      project: paths.project,
      broken: undefined,
      loadDeck: () => Promise.reject(new Error("synthetic project has no runnable deck")),
      node: () => Promise.resolve({ ok: true, output: "" }),
      close: () => Promise.resolve(),
    };
    const { checks } = await judgeProject(paths, { ...scenario, allowedPaths: ["src/"] }, runner);
    expect(checks[0]).toEqual({
      check: "diff-in-scope",
      ok: false,
      message: 'diff-in-scope: the change touched "added.ts", "regular.ts", "replaced.ts", "retargeted.ts", outside the allowed paths "src/".',
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
