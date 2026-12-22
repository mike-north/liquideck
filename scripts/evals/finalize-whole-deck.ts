/** Apply or recover retained whole-deck hand grades, from worktree cwd and absolute study paths. */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { readRunRecord, runPaths } from "./run-dir.ts";
import { assertObserverCwd } from "./subject-end.ts";
import { finalizeWholeDeck } from "./whole-deck-finalization.ts";
import { recoverWholeDeckFinalization } from "./whole-deck-publication.ts";

const [dir, results, evidence, extra] = process.argv.slice(2);
if (dir === undefined || results === undefined || extra !== undefined) {
  console.error("usage: node scripts/evals/finalize-whole-deck.ts <run-dir> <results-file> [<hand-grades-file>]");
  process.exitCode = 2;
} else {
  assertObserverCwd();
  const paths = runPaths(resolve(dir));
  if (evidence !== undefined) await finalizeWholeDeck(paths, resolve(results), JSON.parse(await readFile(resolve(evidence), "utf8")));
  else {
    const record = await readRunRecord(paths);
    if (record.subjectEnd === undefined || !await recoverWholeDeckFinalization(paths, record.subjectEnd, resolve(results))) throw new Error("No validated retained whole-deck finalization intent is available for recovery.");
  }
}
