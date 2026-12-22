/**
 * Whole-deck results are observer artifacts. Their bound destination may
 * never replace the frozen project, prepared reader material, source-end
 * inputs or separately retained raw evidence, even through a parent link.
 */
import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

/** Code-owned outputs also prove a prior/incomplete attempt when no recoverable whole intent exists. */
export const WHOLE_DECK_OUTPUT_FILES = [
  "whole-deck-attempt.json", "whole-deck-admission.json", "whole-deck-mapping.json", "whole-deck-observations.json", "whole-deck-predictions.json", "whole-deck-process-inputs.json", "whole-deck-publication.json", "whole-deck-finalization.json", "whole-deck-grades.json", "whole-deck-error.json",
  "mechanical-results.json", "sealed-scored.json", "scoring-publication.json", "window-claims.json", "window-evidence.json", "window-publication.json", "whole-deck-load-checks.json",
] as const;
/** These prepared/source/process inputs are never output destinations. */
const INPUT_FILES = ["run.json", "subject-end.json", "transcript.jsonl"];
/** None of these complete owned trees is a results publication surface. */
const INPUT_TREES = ["project", "reader", "scoring", "framework", "baseline", "deck-kit", "claude-config", "home"];

/** Resolve a not-yet-created suffix through its existing physical parent without creating anything. */
async function physical(file: string): Promise<string> {
  try { return await realpath(file); }
  catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return join(await physical(dirname(file)), basename(file));
  }
}
/** Whether a physical file belongs to a protected tree, with path-segment rather than prefix semantics. */
function inside(root: string, file: string): boolean {
  const name = relative(root, file);
  return name === "" || name !== ".." && !name.startsWith("../") && !isAbsolute(name);
}

/** Return one physical absolute results identity, refusing frozen/protected destinations before any producer work. */
export async function wholeDeckResultsFile(paths: { readonly dir: string; readonly project: string }, given: string): Promise<string> {
  if (!isAbsolute(given)) throw new Error("Whole-deck result publication requires an absolute observer destination.");
  const entry = await lstat(given).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
  if (entry !== undefined && (!entry.isFile() || entry.isSymbolicLink())) throw new Error("Whole-deck result targets must be regular files, never links or special files.");
  const file = await physical(resolve(given));
  for (const tree of INPUT_TREES) {
    if (inside(await physical(join(paths.dir, tree)), file)) throw new Error("Whole-deck results must remain outside the frozen project and protected run input/evidence trees.");
  }
  for (const name of [...INPUT_FILES, ...WHOLE_DECK_OUTPUT_FILES]) {
    if (file === await physical(join(paths.dir, name))) throw new Error("Whole-deck result target conflicts with a protected retained input/evidence artifact.");
  }
  return file;
}
