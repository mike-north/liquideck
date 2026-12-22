/**
 * Reader truth comes from presses on a project's test deck, including
 * built-in actions written inline. These synthetic projects use only the
 * installed workspace packages, served counts and sentinel URLs; no source
 * fetch or action body may run.
 *
 * @see ../../docs/legibility-phase.md, "How the truth is taken".
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { loadDeck } from "../fixtures/load-deck.ts";
import type { CountKeysScenario } from "./scenario.ts";
import { locateKeys, observe } from "./truth.ts";

/** Synthetic projects stay within the checkout and reuse its installed packages offline. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** Only directories allocated by this test are cleaned up. */
const temporary: string[] = [];

/** The count and label identify the key; the source's name carries no app meaning. */
const SCENARIO: CountKeysScenario = {
  name: "sentinel-counts", dir: "/synthetic", grading: "count-keys", fixture: "counter-only",
  checkpoints: [], description: "offline action observation", sentences: [], sentenceFiles: [],
  persona: "test", realApp: [], model: "claude-sonnet-5-5", allowedPaths: ["src/"],
  counts: { pastDue: 3 }, keys: [{ state: "pastDue", shows: /past due/i, due: "past" }], questions: [],
};

afterEach(async () => {
  for (const dir of temporary.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("reader observation of recorded actions", () => {
  it.each([
    { form: "inline value with inherited hold", sourceName: "unrelated-counts", presses: 'tap: openUrl("instrument-sentinel:tap"),', payloads: ["instrument-sentinel:tap", "instrument-sentinel:tap"] },
    { form: "callback and explicit hold", sourceName: "unrelated-counts", presses: 'tap: () => openUrl("instrument-sentinel:tap"), hold: openUrl("instrument-sentinel:hold"),', payloads: ["instrument-sentinel:tap", "instrument-sentinel:hold"] },
    { form: "named source helper", sourceName: "unrelated-counts", presses: 'tap: openSentinel("instrument-sentinel:tap"),', payloads: ["instrument-sentinel:tap", "instrument-sentinel:tap"] },
    { form: "no action despite an app-named source", sourceName: "omnifocus", presses: "", payloads: [] },
  ])("records $form from the test deck, without running an action or inferring one from a source name", async ({ sourceName, presses, payloads }) => {
    await mkdir(join(ROOT, "temp"), { recursive: true });
    const project = await mkdtemp(join(ROOT, "temp", "observation-"));
    temporary.push(project);
    await mkdir(join(project, "src"));
    await symlink(join(ROOT, "node_modules"), join(project, "node_modules"), "dir");
    await writeFile(join(project, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2024", module: "NodeNext" } }));
    await writeFile(join(project, "src", "source.ts"), `
import { defineSource, openUrl } from "@liquideck/core";
/** Counts are supplied by the test; the fetch must never run. */
export const counts = defineSource({
  name: ${JSON.stringify(sourceName)}, shape: { total: "integer" }, cadenceMs: 60_000,
  fetch: () => { throw new Error("a test must never fetch"); },
});
/** A named helper returns the same built-in action as the inline spelling. */
export const openSentinel = (url: string) => openUrl(url);
`);
    await writeFile(join(project, "src", "deck.ts"), `
import { STREAM_DECK_PLUS_XL, at, defineDeck, key, openUrl, page } from "@liquideck/core";
import { counts, openSentinel } from "./source.js";
/** Presses have no expected data change; their pictures remain the served count. */
const countKey = key({
  read: (view) => view.data(counts).value?.total,
  show: (total) => ({ type: "text", x: 72, y: 72, children: [String(total), "past due"] }),
  ${presses}
});
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [at(0, 0, countKey)])] });
`);
    const loaded = await loadDeck(project, join(project, "deck.mjs"));
    const located = await locateKeys(loaded, SCENARIO);
    expect(located.problems).toEqual([]);
    const key = located.keys.get("pastDue");
    if (key === undefined) throw new Error("the served count identifies the key");
    const observation = await observe(loaded, key, located, {
      id: "open", key: "pastDue", asked: "Tap and hold after counts arrive.",
      events: [{ type: "counts", counts: { pastDue: 3 } }, { type: "tap" }, { type: "hold" }],
    });
    expect(observation.shows.texts).toEqual(["3 past due"]);
    expect(observation.fired).toEqual(payloads.map((payload) => ({ action: "openUrl", payload })));
  });
});
