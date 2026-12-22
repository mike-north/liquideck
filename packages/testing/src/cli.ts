#!/usr/bin/env node
/**
 * The `liquideck-testing` command. Its one verb, `places`, checks the user
 * project in the current directory against its places.
 *
 * Usage: `liquideck-testing places`
 *
 * Prints one line per violation (the file and line, what was found there,
 * the rule, and where the thing belongs) and a count, and exits 1 when
 * there is any; prints one line and exits 0 when the project keeps to its
 * places; exits 2 for a usage mistake or when the directory is not a user
 * project (no `src/`). A project's `check:places` script is this command
 * and nothing else: the rules live in the framework, so the project
 * carries no configuration for them.
 */

import { checkPlaces, formatPlaceViolation, PLACES } from "./places.js";

const USAGE = `Usage: liquideck-testing places\n  Checks the project in the current directory against its places: ${PLACES.join(", ")}.`;

const args = process.argv.slice(2);
if (args.length !== 1 || args[0] !== "places") {
  console.error(USAGE);
  process.exit(2);
}

let violations;
try {
  violations = await checkPlaces(process.cwd());
} catch (error: unknown) {
  console.error(`places: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
if (violations.length === 0) {
  console.log("places: every module under src/ is in its place and no import crosses a rule between places.");
} else {
  for (const violation of violations) {
    console.error(`places: ${formatPlaceViolation(violation)}`);
  }
  console.error(`places: ${String(violations.length)} violation(s).`);
  process.exitCode = 1;
}
