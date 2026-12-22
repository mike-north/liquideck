/**
 * Command-line entry point for the agent-driven scenarios' workspace check.
 *
 * Usage: `node scripts/evals/check.ts`
 *
 * Reads every agent-driven scenario under `scenarios/` and holds each file
 * under its `results/` to the results file's shape, empty or filled, so a
 * run's results cannot drift from the shape the design fixed. It drives no
 * agent and costs nothing; driving a run is the supervisor's, by hand (see
 * the scenario's README).
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { listScenarioDirs } from "../fixtures/scenario.ts";
import { resultsProblems } from "./results.ts";
import { readAgentScenario } from "./scenario.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dirs = await listScenarioDirs(join(root, "scenarios"), "agent");

const problems: string[] = [];
let files = 0;
for (const dir of dirs) {
  const scenario = await readAgentScenario(dir);
  const resultsDir = join(dir, "results");
  const names = (await readdir(resultsDir).catch(() => [])).filter((name) => name.endsWith(".json")).sort();
  for (const name of names) {
    files += 1;
    const raw: unknown = JSON.parse(await readFile(join(resultsDir, name), "utf8"));
    problems.push(...resultsProblems(raw, scenario).map((problem) => `${scenario.name}/results/${name}: ${problem}`));
  }
}

if (problems.length === 0) {
  console.log(`evals: ${String(dirs.length)} agent-driven scenario(s), ${String(files)} results file(s), every one in shape.`);
} else {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
