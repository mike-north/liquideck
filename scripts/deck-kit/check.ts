/**
 * Command-line entry point for the deck-kit check.
 *
 * Usage: `node scripts/deck-kit/check.ts`
 *
 * Reads the plugin under `deck-kit/` and the marketplace entry at the
 * workspace root, runs every structural check, type-checks the example
 * project the skills quote against the framework this workspace builds,
 * checks that the example project keeps to its places,
 * runs the official validator when the `claude` command is present (and
 * says so when it is not), prints one line per finding and exits non-zero
 * on any failure. The workspace must be built first, since the examples
 * resolve the framework through its `dist`.
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { checkExamplePlaces, checkPlugin, formatReport, officialValidation, readPlugin } from "./deck-kit.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const run = promisify(execFile);

/** The examples' type-check: `tsc` on the tsconfig beside this script, which takes in `deck-kit/examples/`. */
async function typeCheckExamples(): Promise<string | undefined> {
  try {
    await run(join(root, "node_modules", ".bin", "tsc"), ["-p", join(root, "scripts", "deck-kit", "examples", "tsconfig.json")], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    return undefined;
  } catch (error: unknown) {
    const { stdout, stderr } = error as { readonly stdout?: unknown; readonly stderr?: unknown };
    return `${typeof stdout === "string" ? stdout : ""}${typeof stderr === "string" ? stderr : ""}`.trim() || String(error);
  }
}

const findings = [...checkPlugin(await readPlugin(root)), ...(await checkExamplePlaces(root))];
const typeErrors = await typeCheckExamples();
if (typeErrors !== undefined) {
  findings.push({ file: "deck-kit/examples", problem: `the examples do not type-check:\n${typeErrors}` });
}
const official = await officialValidation(root);

for (const line of formatReport(findings, official)) {
  console.log(line);
}

if (findings.length === 0 && official.status !== "failed") {
  const skip = official.status === "skipped" ? " (official validator skipped, see above)" : "";
  console.log(`deck-kit: the plugin is structurally sound, and its examples type-check and keep to their places${skip}.`);
} else {
  console.error(`deck-kit: ${String(findings.length + (official.status === "failed" ? 1 : 0))} problem(s).`);
  process.exitCode = 1;
}
