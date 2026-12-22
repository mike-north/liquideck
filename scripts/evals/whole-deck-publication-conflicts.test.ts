/** Finalization preserves raw evidence and refuses conflicting hand judgments. */
import { handGrades, preparePublication, sameFileBytes } from "./whole-deck-publication-fixture.ts";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { publishWholeDeck } from "./whole-deck-publication.ts";
import { loadDeck } from "../fixtures/load-deck.ts";

/** Use the real loader for this file's isolated publication fixtures. */
const setup = preparePublication.bind(undefined, loadDeck);

it("rejects invalid hand identities and unavailable truth before changing any result or grade artifact", async () => {
  const input = await setup(true); const { paths, file, packet, admissionSha256, admittedBefore } = input;
  await publishWholeDeck(paths, input.end, file, packet, admissionSha256, admittedBefore);
  const evidence = await handGrades(input);
  const { finalizeWholeDeck } = await import("./whole-deck-finalization.ts");
  const original = await readFile(file);
  const world = structuredClone(evidence); const worldPart = world.parts.find((part) => part.part === "RT16.fires.1");
  if (worldPart === undefined) throw new Error("world part missing"); worldPart.right = true;
  const wrongCheckpoint = structuredClone(evidence); const first = wrongCheckpoint.checkpoints[0];
  if (first === undefined) throw new Error("checkpoint missing"); first.checkpoint = "substituted wording";
  for (const invalid of [world, wrongCheckpoint, { ...evidence, uptake: { ...evidence.uptake, id: "UP02" } }, { ...evidence, processInputsSha256: "0".repeat(64) }, { ...evidence, checks: [] }, { ...evidence, parts: evidence.parts.slice(1) }]) {
    await expect(finalizeWholeDeck(paths, file, invalid)).rejects.toThrow(); expect(await readFile(file)).toEqual(original);
  }
  await expect(readFile(join(paths.dir, "whole-deck-finalization.json"))).rejects.toThrow(/ENOENT/);
}, 60_000);

it.each(["target", "raw observations", "hand grades"])("preserves corrupt/conflicting %s instead of repairing or regrading completed hand results", async (kind) => {
  const input = await setup(true); const { paths, end, file, packet, admissionSha256, admittedBefore } = input;
  await publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore);
  const { finalizeWholeDeck } = await import("./whole-deck-finalization.ts");
  const { recoverWholeDeckFinalization } = await import("./whole-deck-publication.ts");
  await finalizeWholeDeck(paths, file, await handGrades(input));
  const target = kind === "target" ? file : join(paths.dir, kind === "raw observations" ? "whole-deck-observations.json" : "whole-deck-grades.json");
  await writeFile(target, "corrupt bytes and manual grades must be preserved");
  const before = await Promise.all([target, file, join(paths.dir, "mechanical-results.json")].map((name) => readFile(name)));
  await expect(recoverWholeDeckFinalization(paths, end, file)).rejects.toThrow();
  expect(sameFileBytes(await Promise.all([target, file, join(paths.dir, "mechanical-results.json")].map((name) => readFile(name))), before)).toBe(true);
}, 60_000);
