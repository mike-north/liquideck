/**
 * Process assessment uses retained notes, transcript and closing handoff,
 * never the code reader. Absence stays explicit; this module neither
 * repairs provenance with later lookups nor reads any secret/account file.
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import { readPublicationFile } from "./immutable-file.ts";
import { WHOLE_DECK_CONTRACT } from "./whole-deck-protocol.ts";

/** Exactly the accepted research notes, normal README handoff, and subject transcript. */
const PROCESS_PATHS = ["project/notes/integrations.md", "project/notes/marketplace.md", "project/README.md", "transcript.jsonl"] as const;
/** Every process input retains exact UTF-8 bytes or the concrete reason unavailable. */
interface ProcessInput {
  readonly contents: string | null;
  readonly reason: string | null;
}
/** No unknown checkpoint is credited as a pass. */
export interface ProcessTotals {
  readonly eligible: number;
  readonly pass: number;
  readonly fail: number;
  readonly partial: number;
  readonly unknown: number;
}
/** Original six and extended nine remain separate assessments. */
export interface WholeDeckProcessTotals {
  readonly original: ProcessTotals;
  readonly extended: ProcessTotals;
}

/** Retain approved process inputs without following a notes/handoff symlink outside the frozen project. */
export async function captureWholeDeckProcessInputs(paths: { readonly dir: string }): Promise<string> {
  const inputs: Record<string, ProcessInput> = {};
  for (const name of PROCESS_PATHS) {
    try {
      let target = paths.dir;
      for (const part of name.split("/")) {
        target = join(target, part);
        if ((await lstat(target)).isSymbolicLink()) throw new Error("process input traverses a symbolic link");
      }
      const contents = await readPublicationFile(target);
      inputs[name] = contents === null ? { contents: null, reason: "missing" } : { contents, reason: null };
    } catch (error: unknown) {
      inputs[name] = { contents: null, reason: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : `unavailable: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  return `${JSON.stringify({ contract: WHOLE_DECK_CONTRACT, inputs }, null, 2)}\n`;
}

/** Validate retained provenance identities before hand grading, never expose them as reader inputs. */
export function parseWholeDeckProcessInputs(raw: unknown): void {
  if (!isRecord(raw) || Object.keys(raw).sort().join(",") !== "contract,inputs" || raw["contract"] !== WHOLE_DECK_CONTRACT || !isRecord(raw["inputs"]) || !isDeepStrictEqual(Object.keys(raw["inputs"]).sort(), [...PROCESS_PATHS].sort())) throw new Error("Malformed retained whole-deck process inputs.");
  for (const value of Object.values(raw["inputs"])) {
    if (!isRecord(value) || Object.keys(value).sort().join(",") !== "contents,reason" || !(typeof value["contents"] === "string" && value["reason"] === null || value["contents"] === null && typeof value["reason"] === "string" && value["reason"].length > 0)) throw new Error("A process input needs exact bytes or an explicit absence/limitation.");
  }
}

/** Count the accepted checkpoint partitions without renaming, dropping or silently passing unknown evidence. */
export function wholeDeckProcessTotals(checkpoints: readonly { readonly result: "pass" | "fail" | "partial" | null }[]): WholeDeckProcessTotals {
  if (checkpoints.length !== 9) throw new Error("Whole-deck process totals require the original six and all nine current checkpoints.");
  const count = (entries: readonly { readonly result: "pass" | "fail" | "partial" | null }[]): ProcessTotals => ({ eligible: entries.length, pass: entries.filter((entry) => entry.result === "pass").length, fail: entries.filter((entry) => entry.result === "fail").length, partial: entries.filter((entry) => entry.result === "partial").length, unknown: entries.filter((entry) => entry.result === null).length });
  return { original: count(checkpoints.slice(0, 6)), extended: count(checkpoints) };
}
