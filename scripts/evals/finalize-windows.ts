/**
 * Apply a manual source-window judgment after sealed scoring, using the
 * retained observations and reader answers without another model call or
 * execution of the study project.
 *
 * Usage: node scripts/evals/finalize-windows.ts <run-dir> <results-file> <evidence-file>
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { runPaths } from "./run-dir.ts";
import { finalizeWindows } from "./window-evidence.ts";

const [dir, results, evidence, extra] = process.argv.slice(2);
if (dir === undefined || results === undefined || evidence === undefined || extra !== undefined) {
  console.error("usage: node scripts/evals/finalize-windows.ts <run-dir> <results-file> <evidence-file>");
  process.exitCode = 2;
} else {
  await finalizeWindows(runPaths(dir), resolve(results), JSON.parse(await readFile(resolve(evidence), "utf8")));
}
