/**
 * Final hand delivery/intent/prediction/UP01/process grading consumes only
 * retained sealed evidence. It cannot execute the project, call a reader,
 * replace raw mechanics or regrade a different historical input.
 */
import { join } from "node:path";

import { readRunRecord } from "./run-dir.ts";
import type { RunPaths } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { assertObserverCwd, assertScored, OBSERVER_CWD } from "./subject-end.ts";
import { applyWholeDeckGrades } from "./whole-deck-grades.ts";
import { publishWholeDeckFinalization, retainedWholeDeckPacket } from "./whole-deck-publication.ts";
import { wholeDeckResultsFile } from "./whole-deck-target.ts";
import { readInstruments } from "./whole-deck.ts";

/** Apply exactly one final hand judgment after the actual sealed scoring boundary. */
export async function finalizeWholeDeck(paths: RunPaths, givenFile: string, evidence: unknown): Promise<void> {
  assertObserverCwd();
  const file = await wholeDeckResultsFile(paths, givenFile);
  const record = await readRunRecord(paths);
  if (record.arm !== "jsx" || record.scenario !== "whole-deck" || record.subjectEnd === undefined) throw new Error("Historical or incomplete whole-deck runs cannot receive final hand grades.");
  await assertScored(paths, record.subjectEnd, file);
  const packet = await retainedWholeDeckPacket(paths, record.subjectEnd, file);
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios", "whole-deck"));
  if (scenario.grading !== "whole-deck" || scenario.study === undefined) throw new Error("Final whole-deck grading requires the accepted current study contract.");
  const after = applyWholeDeckGrades(packet, record.subjectEnd.manifestSha256, scenario, await readInstruments(scenario), evidence);
  await publishWholeDeckFinalization(paths, record.subjectEnd, file, after, `${JSON.stringify(evidence, null, 2)}\n`);
}
