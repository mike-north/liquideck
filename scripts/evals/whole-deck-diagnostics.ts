/**
 * Completed whole-deck load/check evidence is diagnostic-only: it admits no
 * mapping, supplies no observation truth and grades nothing. Retention does
 * not execute project code or grant permission for another attempt. A packet
 * survives later scorer rejection and can never replace an earlier packet.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { judgeProject } from "./judge.ts";
import type { RunPaths, SubjectEnd } from "./run-dir.ts";
import type { SealedChildDiagnostics } from "./sealed-runner.ts";

/**
 * Retain the completed verdicts and original load cause before subsequent
 * integrity, mapping or scoring checks can reject. Source-end and raw record
 * identity explain which inputs were checked; they assert no successful load
 * or integrity validation. A null attempt digest means no scoring admission
 * is associated with this packet, as with an independently authorized
 * standalone load/check call. This helper only retains its supplied evidence.
 * Child diagnostics, when supplied, are bounded untrusted output/exit facts,
 * separate from both the original load cause and every check's verdict.
 *
 * @internal
 */
export async function retainWholeDeckLoadChecks(paths: Pick<RunPaths, "dir" | "record">, end: SubjectEnd, judged: Awaited<ReturnType<typeof judgeProject>>, attemptSha256: string | null = null, sealedChild: SealedChildDiagnostics | null = null): Promise<void> {
  const packet = {
    kind: "whole-deck-load-check-diagnostics",
    subjectEnd: end,
    runRecordSha256: createHash("sha256").update(await readFile(paths.record)).digest("hex"),
    attemptSha256,
    deckLoaded: judged.deck !== undefined,
    loadError: judged.loadError ?? null,
    checks: judged.checks,
    sealedChild,
  };
  // An exclusive write refuses even identical bytes: diagnostics are evidence
  // of one completed call, never idempotent publication or replay authority.
  await writeFile(join(paths.dir, "whole-deck-load-checks.json"), `${JSON.stringify(packet, null, 2)}\n`, { flag: "wx" });
}
