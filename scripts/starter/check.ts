/**
 * Command-line entry point for the starter check.
 *
 * Usage: `node scripts/starter/check.ts`
 *
 * Fails when deck-kit's starter differs from what `fixtures/counter-only`
 * and this checkout's framework versions make, printing one line per file
 * that differs. It only reads: `pnpm run fix:starter` writes the starter.
 */
import { fileURLToPath } from "node:url";

import { STARTER_DIR, STARTER_FIXTURE, starterDifferences } from "./starter.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const differences = await starterDifferences(root);

if (differences.length === 0) {
  console.log(`starter: ${STARTER_DIR} is what fixtures/${STARTER_FIXTURE} makes, with this checkout's framework versions.`);
} else {
  for (const difference of differences) {
    console.error(`starter: ${STARTER_DIR}/${difference}`);
  }
  console.error(`starter: ${String(differences.length)} file(s) differ from what fixtures/${STARTER_FIXTURE} makes; run pnpm run fix:starter.`);
  process.exitCode = 1;
}
