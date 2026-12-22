/**
 * Command-line entry point for an eval run's prepare step.
 *
 * Usage: `node scripts/evals/prepare.ts <scenario> <run-name> [--into <dir>]`
 *
 * Prepares `<dir>/<run-name>` (by default under the system's temporary
 * directory, never inside this repository) for one run of the agent-driven
 * scenario: the framework packed, the scenario's fixture as a standalone
 * installed project, its baseline, a frozen copy of deck-kit, and empty
 * configuration directories for the agent and the reader. Prints the run
 * directory and the next command. The workspace must be built first
 * (`pnpm run build`).
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { DEFAULT_RUNS_DIR, prepareRun } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { values, positionals } = parseArgs({ allowPositionals: true, options: { into: { type: "string" } } });
const [scenarioName, runName] = positionals;

if (scenarioName === undefined || runName === undefined || runName.includes("/")) {
  console.error("usage: node scripts/evals/prepare.ts <scenario> <run-name> [--into <dir>]");
  process.exitCode = 2;
} else {
  const scenario = await readAgentScenario(join(root, "scenarios", scenarioName));
  const paths = await prepareRun(root, scenario, join(values.into ?? DEFAULT_RUNS_DIR, runName));
  console.log(`prepared ${paths.dir} for ${scenario.name}`);
  console.log(`the agent works in ${paths.project}`);
  console.log(`next: node scripts/evals/turn.ts ${paths.dir} --sentence 1`);
}
