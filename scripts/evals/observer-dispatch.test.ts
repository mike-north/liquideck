/** Reader observations keep their cwd in the worktree and target the subject absolutely. */
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { runClaude } from "./claude.ts";
import { dispatchReader } from "./judge.ts";
import { readerPrompt } from "./prediction.ts";
import { readAgentScenario } from "./scenario.ts";
import { readInstruments, readingPrompt } from "./whole-deck.ts";
import { runPaths } from "./run-dir.ts";
import { OBSERVER_CWD } from "./subject-end.ts";

vi.mock("./claude.ts", async (original) => ({
  ...await original<typeof import("./claude.ts")>(),
  runClaude: vi.fn().mockResolvedValue({ code: 1, stdout: "", stderr: "sentinel reader stop" }),
}));

const temporary: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("launches the reader with a worktree cwd and an absolute project path in its retained prompt", async () => {
  await mkdir(join(OBSERVER_CWD, "temp"), { recursive: true });
  const dir = await mkdtemp(join(OBSERVER_CWD, "temp", "observer-dispatch-"));
  temporary.push(dir);
  const paths = runPaths(dir);
  vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "sentinel-not-a-credential");
  await expect(dispatchReader(paths, "sentinel-model", "the questions", {})).rejects.toThrow("sentinel reader stop");
  const options = vi.mocked(runClaude).mock.calls[0]?.[1];
  expect(options?.cwd).toBe(OBSERVER_CWD);
  expect(options?.input).toContain(paths.project);
  expect(options?.input).toContain("Use absolute target paths");
  expect(await readFile(join(paths.reader, "prompt.md"), "utf8")).toBe(options?.input);
});

it("retains reader output but refuses a reply when the reader could not receive its prompt", async () => {
  await mkdir(join(OBSERVER_CWD, "temp"), { recursive: true });
  const dir = await mkdtemp(join(OBSERVER_CWD, "temp", "observer-input-failure-"));
  temporary.push(dir);
  const paths = runPaths(dir);
  const stdout = '{"structured_output":{"answers":[]}}';
  const failedInput = { code: 0, stdout, stderr: "reader closed stdin", inputError: "Error: write EPIPE" };
  vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "sentinel-not-a-credential");
  vi.mocked(runClaude).mockResolvedValueOnce(failedInput);

  await expect(dispatchReader(paths, "sentinel-model", "the questions", {})).rejects.toThrow(/EPIPE[\s\S]*reader closed stdin/);
  expect(await readFile(join(paths.reader, "result.json"), "utf8")).toBe(stdout);
});

it.each(["count-keys", "whole-deck"])("gives %s readers one unambiguous absolute study target while retaining the worktree cwd", async (grading) => {
  await mkdir(join(OBSERVER_CWD, "temp"), { recursive: true });
  const dir = await mkdtemp(join(OBSERVER_CWD, "temp", "observer-mode-"));
  temporary.push(dir);
  const paths = runPaths(dir);
  vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "sentinel-not-a-credential");
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios", grading === "whole-deck" ? "whole-deck" : "omnifocus-counts"));
  const prompt = scenario.grading === "whole-deck"
    ? readingPrompt((await readInstruments(scenario)).questions)
    : readerPrompt(scenario, { keys: new Map(), problems: [], unreadable: new Map() }, new Map());
  await expect(dispatchReader(paths, "sentinel-model", prompt, {})).rejects.toThrow("sentinel reader stop");
  const options = vi.mocked(runClaude).mock.calls[0]?.[1];
  const input = options?.input.replaceAll("\\`", "`");
  expect(options?.cwd).toBe(OBSERVER_CWD);
  expect(input).toContain(`Read only the study project at this absolute path: ${paths.project}.`);
  expect(input).toContain("Use absolute target paths for every read");
  expect(input).toContain("the project at the absolute path supplied with these questions");
  expect(input).not.toContain("the project in your working directory");
  if (grading === "whole-deck") expect(input).toContain("Project-relative paths, including `src/` and `test/`, are relative to that supplied project path");
  expect(await readFile(join(paths.reader, "prompt.md"), "utf8")).toBe(options?.input);
});
