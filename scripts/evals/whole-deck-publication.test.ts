/** Whole-deck publication resumes interrupted writes from retained evidence. */
import { fault, preparePublication } from "./whole-deck-publication-fixture.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publishWholeDeck, recoverWholeDeckPublication } from "./whole-deck-publication.ts";
import { loadDeck } from "../fixtures/load-deck.ts";

/** Use the real loader for this file's isolated publication fixtures. */
const setup = preparePublication.bind(undefined, loadDeck);

describe("immutable whole-deck publication", () => {
  it("refuses an incomplete observation corpus before changing a target or retained evidence", async () => {
    const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(); const original = await readFile(file);
    await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/observations|corpus|contract/i);
    expect(await readFile(file)).toEqual(original);
    expect(await recoverWholeDeckPublication(paths, end, file)).toBe("none");
  });
});

it.each(["whole-deck-publication.json", "whole-deck-observations.json", "whole-deck-predictions.json", "scoring-publication.json", "mechanical-results.json", "window-claims.json", "sealed-scored.json"])("completes an interrupted %s from retained exact intent with no producer callbacks", async (boundary) => {
  const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(true);
  const original = await readFile(file);
  fault.file = join(paths.dir, boundary);
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/synthetic whole-deck publication interruption/);
  const state = await recoverWholeDeckPublication(paths, end, file);
  expect(state).toBe(boundary === "sealed-scored.json" ? "complete" : "recovered");
  expect(await readFile(file, "utf8")).toBe(packet.results);
  expect(await readFile(join(paths.dir, "whole-deck-observations.json"), "utf8")).toBe(packet.observations);
  expect(await recoverWholeDeckPublication(paths, end, file)).toBe("complete");
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/already retained/);
  expect(await readFile(file)).not.toEqual(original);
}, 60_000);
