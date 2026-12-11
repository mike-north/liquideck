/** Publication recovery preserves conflicting evidence and respects the admitted input bytes. */
import { fault, preparePublication, sameFileBytes } from "./whole-deck-publication-fixture.ts";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { publishWholeDeck, recoverWholeDeckPublication } from "./whole-deck-publication.ts";
import { loadDeck } from "../fixtures/load-deck.ts";

/** Use the real loader for this file's isolated publication fixtures. */
const setup = preparePublication.bind(undefined, loadDeck);

it.each(["corrupt evidence", "conflicting target", "incomplete source end", "changed frozen role"])("preserves every original byte when recovery finds %s", async (failure) => {
  const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(true);
  fault.file = join(paths.dir, "mechanical-results.json");
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/interruption/);
  if (failure === "corrupt evidence") await writeFile(join(paths.dir, "whole-deck-observations.json"), "corrupt retained observations");
  if (failure === "conflicting target") await writeFile(file, "hand grades must remain byte-identical");
  if (failure === "incomplete source end") await writeFile(join(paths.dir, "subject-end.json"), "{}");
  if (failure === "changed frozen role") await writeFile(join(paths.reader, "plugin/agents/reader.md"), "changed role");
  const before = await Promise.all([file, join(paths.dir, "whole-deck-observations.json"), join(paths.dir, "mechanical-results.json")].map((name) => readFile(name)));
  await expect(recoverWholeDeckPublication(paths, end, file)).rejects.toThrow();
  const after = await Promise.all([file, join(paths.dir, "whole-deck-observations.json"), join(paths.dir, "mechanical-results.json")].map((name) => readFile(name)));
  expect(sameFileBytes(after, before)).toBe(true);
}, 60_000);
