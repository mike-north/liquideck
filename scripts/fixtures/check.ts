/**
 * Command-line entry point for the fixture scenarios.
 *
 * Usage: `node scripts/fixtures/check.ts [scenario ...]`
 *
 * Runs every scenario under `scenarios/` (or only the named ones), prints
 * one report per scenario, and exits non-zero when any check failed. Work
 * copies are left under `temp/` for inspection.
 */

import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { formatReport, runScenario } from "./run.ts";
import { listScenarioDirs } from "./scenario.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const paths = { fixturesDir: join(root, "fixtures"), tempDir: join(root, "temp") };
const scenariosDir = join(root, "scenarios");

const wanted = process.argv.slice(2);
const dirs = wanted.length === 0 ? await listScenarioDirs(scenariosDir) : wanted.map((name) => join(scenariosDir, name));

let failed = 0;
for (const dir of dirs) {
  const report = await runScenario(paths, dir);
  console.log(formatReport(report));
  if (!report.ok) {
    failed += 1;
  }
}

if (failed === 0) {
  console.log(`fixtures: ${String(dirs.length)} scenario(s), every check passed.`);
} else {
  console.error(`fixtures: ${String(failed)} of ${String(dirs.length)} scenario(s) failed.`);
  process.exitCode = 1;
}
