/**
 * Running a scenario: prepare a work copy of its fixture, apply the change,
 * run the four checks, report.
 *
 * The three steps are exported separately on purpose. A recorded scenario
 * uses all three. A later agent eval uses the first to hand an agent a fresh
 * copy of the fixture, skips the second because the agent makes the change,
 * and uses the third to judge the result against the same `scenario.json`.
 */

import { join } from "node:path";

import { checkDiffInScope, checkKeys, checkProjectPlaces, checkTests } from "./checks.ts";
import type { CheckResult } from "./checks.ts";
import { CHANGE_DIR, readScenario } from "./scenario.ts";
import type { Scenario } from "./scenario.ts";
import { trustedRunner } from "./trusted-runner.ts";
import { applyChange, changedScopePaths, prepareWorkdir } from "./workdir.ts";

/** Where the workspace keeps its fixtures, scenarios and work copies. */
export interface WorkspacePaths {
  /** The `fixtures/` directory. */
  readonly fixturesDir: string;
  /** The `temp/` directory work copies go under; must sit directly under the workspace root. */
  readonly tempDir: string;
}

/** The outcome of one scenario. */
export interface ScenarioReport {
  /** The scenario. */
  readonly scenario: Scenario;
  /** Where the work copy is, left in place for inspection. */
  readonly workdir: string;
  /** One verdict per check, in report order. */
  readonly results: readonly CheckResult[];
  /** Whether every check passed. */
  readonly ok: boolean;
}

/**
 * The work directory a scenario uses: `temp/scenario-<name>` by default, or
 * a sibling with a distinguishing suffix so concurrent runs never share one.
 */
export function workdirFor(paths: WorkspacePaths, scenario: Scenario, suffix = ""): string {
  return join(paths.tempDir, `scenario-${scenario.name}${suffix}`);
}

/**
 * Step 1: a fresh copy of the scenario's fixture at `workdir`.
 */
export async function prepareScenarioWorkdir(paths: WorkspacePaths, scenario: Scenario, workdir: string): Promise<void> {
  await prepareWorkdir(join(paths.fixturesDir, scenario.fixture), workdir);
}

/**
 * Step 2: the scenario's recorded change applied to the copy.
 */
export async function applyScenarioChange(scenario: Scenario, workdir: string): Promise<void> {
  await applyChange(workdir, join(scenario.dir, CHANGE_DIR), scenario.remove);
}

/**
 * Step 3: the four checks on the changed copy, every one run regardless of
 * the others.
 *
 * The diff is computed first, before anything is bundled or built inside the
 * copy.
 *
 * @returns The verdicts in report order.
 */
export async function runChecks(paths: WorkspacePaths, scenario: Scenario, workdir: string): Promise<CheckResult[]> {
  const fixtureDir = join(paths.fixturesDir, scenario.fixture);
  const results: CheckResult[] = [];

  results.push(checkDiffInScope(await changedScopePaths(fixtureDir, workdir), scenario.allowedPaths));
  results.push(await checkProjectPlaces(workdir));

  // A scenario's work copy is this repository's fixture with its recorded change, so it runs as trusted code.
  const runner = trustedRunner(workdir, `${workdir}.deck.mjs`);
  try {
    const loaded = await runner.loadDeck();
    results.push(await checkKeys(loaded, scenario.keys));
  } catch (error: unknown) {
    results.push({ check: "keys", ok: false, message: `keys: the deck could not be loaded: ${error instanceof Error ? error.message : String(error)}` });
  }

  results.push(await checkTests(runner));
  return results;
}

/**
 * Run one scenario end to end.
 *
 * @param paths - The workspace's fixture and temp directories.
 * @param scenarioDir - The scenario's directory.
 * @param workdirSuffix - Appended to the work directory's name; see {@link workdirFor}.
 * @returns The report.
 */
export async function runScenario(paths: WorkspacePaths, scenarioDir: string, workdirSuffix = ""): Promise<ScenarioReport> {
  const scenario = await readScenario(scenarioDir);
  const workdir = workdirFor(paths, scenario, workdirSuffix);
  await prepareScenarioWorkdir(paths, scenario, workdir);
  await applyScenarioChange(scenario, workdir);
  const results = await runChecks(paths, scenario, workdir);
  return { scenario, workdir, results, ok: results.every((result) => result.ok) };
}

/**
 * A report as the command prints it: one line per check, failures marked.
 *
 * @param report - The scenario's outcome.
 * @returns The text, without a trailing newline.
 */
export function formatReport(report: ScenarioReport): string {
  const lines = [`scenario ${report.scenario.name} (fixture ${report.scenario.fixture}): ${report.scenario.description}`];
  for (const result of report.results) {
    const [first = "", ...rest] = result.message.split("\n");
    lines.push(`  ${result.ok ? "ok  " : "FAIL"}  ${first}`);
    for (const line of rest) {
      lines.push(`        ${line}`);
    }
  }
  return lines.join("\n");
}
