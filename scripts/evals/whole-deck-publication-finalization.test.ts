/** Publication finalizes and recovers hand judgments from retained evidence. */
import { fault, handGrades, preparePublication, sameFileBytes } from "./whole-deck-publication-fixture.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { publishWholeDeck, recoverWholeDeckPublication } from "./whole-deck-publication.ts";
import { loadDeck } from "../fixtures/load-deck.ts";

/** Use the real loader for this file's isolated publication fixtures. */
const setup = preparePublication.bind(undefined, loadDeck);

it("finalizes all hand grades from retained sealed evidence while preserving raw mechanics and refusing a different historical judgment", async () => {
  const input = await setup(true);
  const { paths, end, file, packet, admissionSha256, admittedBefore } = input;
  await publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore);
  const evidence = await handGrades(input);
  const immutable = await Promise.all(["mechanical-results.json", "whole-deck-observations.json", "whole-deck-predictions.json", "sealed-scored.json"].map((name) => readFile(join(paths.dir, name))));
  const { finalizeWholeDeck } = await import("./whole-deck-finalization.ts");
  await finalizeWholeDeck(paths, file, evidence);
  const result = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  expect(result["delivered"]).toMatchObject({ items: 255, delivered: 255, share: 1 });
  expect(result["readingTest"]).toMatchObject({ parts: 67, right: 67, accuracy: 1, coverage: { original: { eligible: 70, scored: 67 }, rt23: { eligible: 4, scored: 4, right: 4 } } });
  expect(result["process"]).toEqual({ original: { eligible: 6, pass: 6, fail: 0, partial: 0, unknown: 0 }, extended: { eligible: 9, pass: 6, fail: 0, partial: 3, unknown: 0 } });
  expect(result["study"]).toMatchObject({ uptake: { id: "UP01", result: "partial" } });
  expect(sameFileBytes(await Promise.all(["mechanical-results.json", "whole-deck-observations.json", "whole-deck-predictions.json", "sealed-scored.json"].map((name) => readFile(join(paths.dir, name)))), immutable)).toBe(true);
  const final = await readFile(file);
  await finalizeWholeDeck(paths, file, evidence);
  expect(await readFile(file)).toEqual(final);
  await expect(finalizeWholeDeck(paths, file, { ...evidence, uptake: { ...evidence.uptake, result: "pass" } })).rejects.toThrow(/differs|conflict|immutable|retained/i);
  expect(await readFile(file)).toEqual(final);
  expect(await recoverWholeDeckPublication(paths, end, file)).toBe("complete");
}, 60_000);

it.each(["whole-deck-finalization.json", "whole-deck-grades.json", "results.json"])("recovers final hand publication after %s without another grading input or producer", async (boundary) => {
  const input = await setup(true); const { paths, end, file, packet, admissionSha256, admittedBefore } = input;
  await publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore);
  const evidence = await handGrades(input);
  const { finalizeWholeDeck } = await import("./whole-deck-finalization.ts");
  const { recoverWholeDeckFinalization } = await import("./whole-deck-publication.ts");
  const raw = await readFile(join(paths.dir, "whole-deck-observations.json"));
  fault.file = join(paths.dir, boundary);
  await expect(finalizeWholeDeck(paths, file, evidence)).rejects.toThrow(/synthetic whole-deck publication interruption/);
  await expect(recoverWholeDeckFinalization(paths, end, file)).resolves.toBe(true);
  expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ delivered: { items: 255, delivered: 255 }, study: { uptake: { id: "UP01", result: "partial" } } });
  expect((await readFile(join(paths.dir, "whole-deck-observations.json"))).equals(raw)).toBe(true);
  const final = await readFile(file);
  await recoverWholeDeckFinalization(paths, end, file);
  expect(await readFile(file)).toEqual(final);
}, 60_000);
