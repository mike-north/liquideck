/** Sealed public surface reads must be current without invoking the separate raw-picture observer. */
import { rm, writeFile } from "node:fs/promises";

import { afterEach, expect, it } from "vitest";

import { runPaths } from "./run-dir.ts";
import { sealApplies } from "./seal.ts";
import { openSealedRunner } from "./sealed-runner.ts";
import { assertSubjectUnchanged, freezeSubject } from "./subject-end.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";

const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

const readings = ["initial", "serve", "press", "hold", "turn", "advance", "replug"].flatMap((stage) => [false, true].map((afterEvidence) => ({ stage, afterEvidence })));

it.skipIf(process.platform !== "darwin").each(readings)("reads actual current dial/strip after $stage (earlier evidence=$afterEvidence) without another evidence refresh", async ({ stage, afterEvidence }) => {
  expect(await sealApplies()).toBe(true);
  const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
  const paths = runPaths(fixture.dir);
  const end = await freezeSubject(paths, new Date().toISOString());
  await writeFile(paths.record, JSON.stringify({ scenario: "whole-deck", arm: "jsx", subjectEnd: end, turns: [] }));
  const runner = await openSealedRunner(paths);
  try {
    const loaded = await runner.loadDeck();
    const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40:00" });
    const audio = loaded.sources.find((source) => source.name === "fixture-audio");
    if (audio === undefined || live.dial === undefined || live.strip === undefined || live.advance === undefined) throw new Error("Synthetic public surface capabilities missing.");
    if (afterEvidence) await live.evidence?.();
    // These outcomes follow the fixture's explicit dial state/action patch
    // behavior. No captured snapshot or study answer key supplies them.
    let dial = 1; let texts = ["Desk", "10"]; let strip: string[] = [];
    if (stage === "initial") { dial = 6; texts = ["focus", "25:00"]; }
    else {
      await live.serve(audio, { output: "Desk", volume: 10, muted: false, connected: [{ name: "Desk" }], micMuted: true });
      if (stage === "press") { await live.dial(1).press(); texts = ["Desk", "muted"]; }
      if (stage === "hold") { await live.dial(5).hold(); strip = ["timeline 08:00—18:00"]; }
      if (stage === "turn") { await live.dial(5).hold(); await live.dial(1).turn(2); texts = ["Desk", "14"]; }
      if (stage === "advance") { await live.dial(6).press(); await live.advance(10_000); dial = 6; texts = ["focus", "24:50"]; }
      if (stage === "replug") { await live.dial(5).hold(); await live.serve(audio, { output: "Desk", volume: 22, muted: false, connected: [{ name: "Desk" }], micMuted: true }); await live.replug(); texts = ["Desk", "22"]; strip = ["timeline 08:00—18:00"]; }
    }
    expect(live.dial(dial).texts).toEqual(texts);
    expect(loaded.projectTree(live.dial(dial).shows)).toMatchObject({ texts });
    expect(live.strip.texts).toEqual(strip);
    if (strip.length === 0) expect(live.strip.shows).toBeNull();
    else expect(loaded.projectTree(live.strip.shows)).toMatchObject({ texts: strip });
    expect(runner.broken).toBeUndefined();
    await expect(assertSubjectUnchanged(paths, end)).resolves.toBeUndefined();
  } finally { await runner.close(); }
}, 60_000);
