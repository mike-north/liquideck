/** Publication checks that admission and target bytes stay fixed across write boundaries. */
import { fault, preparePublication } from "./whole-deck-publication-fixture.ts";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { publishWholeDeck, recoverWholeDeckPublication } from "./whole-deck-publication.ts";
import { loadDeck } from "../fixtures/load-deck.ts";

/** Use the real loader for this file's isolated publication fixtures. */
const setup = preparePublication.bind(undefined, loadDeck);

it("refuses an admission changed after its original checked digest was returned, before approving publication", async () => {
  const { createHash } = await import("node:crypto");
  const { paths, end, file, packet, admittedBefore } = await setup(true);
  const admission = join(paths.dir, "whole-deck-admission.json");
  const original = await readFile(admission, "utf8");
  const expected = createHash("sha256").update(original).digest("hex");
  await writeFile(admission, `${original} `);
  const before = await readFile(file);
  await expect(publishWholeDeck(paths, end, file, packet, expected, admittedBefore)).rejects.toThrow(/admission.*digest|admission.*changed/i);
  expect(await readFile(file)).toEqual(before);
  expect(await readFile(admission, "utf8")).toBe(`${original} `);
}, 60_000);

it("rejects changed target bytes against the original admitted target before preparing a publication intent", async () => {
  const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(true);
  const edited = "Human result edit before whole publication\n"; await writeFile(file, edited);
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/target|result.*changed|conflict/i);
  expect(await readFile(file, "utf8")).toBe(edited);
  expect(await recoverWholeDeckPublication(paths, end, file)).toBe("none");
}, 60_000);

it("preserves an edit after whole intent retention before the composed sealed publisher can read the target", async () => {
  const { paths, end, file, packet, admissionSha256, admittedBefore } = await setup(true);
  const edited = "Human result edit between publication boundaries\n";
  fault.editAfter = join(paths.dir, "whole-deck-publication.json"); fault.target = file; fault.replacement = edited;
  await expect(publishWholeDeck(paths, end, file, packet, admissionSha256, admittedBefore)).rejects.toThrow(/target|result.*changed|conflict/i);
  expect(await readFile(file, "utf8")).toBe(edited);
  const retained = JSON.parse(await readFile(join(paths.dir, "whole-deck-publication.json"), "utf8")) as { before: string; claims: string };
  expect(retained.before).toBe(admittedBefore);
  const { createHash } = await import("node:crypto");
  expect(JSON.parse(retained.claims)).toMatchObject({ targetBeforeSha256: createHash("sha256").update(admittedBefore).digest("hex") });
  await expect(recoverWholeDeckPublication(paths, end, file)).rejects.toThrow(/target|result|conflict/i);
  expect(await readFile(file, "utf8")).toBe(edited);
}, 60_000);
