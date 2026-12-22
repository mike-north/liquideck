/**
 * The world every test starts in unless it says otherwise: a weekday
 * morning, OmniFocus answering the test lists and no focus timer running.
 * A test takes `{ live }` from `test` and gets the deck already started in
 * it; a test that needs another clock or another serving imports
 * `startDeck` and starts the deck itself, so its own line carries the
 * difference.
 *
 * The fixture is Vitest's `test.extend`, in the project: `@liquideck/testing`
 * stays free of any runner.
 */
import { serving, startDeck, type TestDeck } from "@liquideck/testing";
import { test as base } from "vitest";
import deck from "../src/deck.js";
import { focus } from "../src/sources/focus.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";

/** The moment the default world starts at. */
export const MORNING = "2026-11-02T10:40";

/** `test`, with the started deck as `live`. */
export const test = base.extend<{ live: TestDeck }>({
  // Vitest reads the fixtures a function wants from its first argument's pattern, so it must be a pattern, even an empty one.
  // eslint-disable-next-line no-empty-pattern
  live: async ({}, use) => {
    await use(await startDeck(deck, { at: MORNING, data: [serving(omnifocus, LISTS), serving(focus, { endsAt: undefined, pausedLeftMs: undefined, ended: undefined })] }));
  },
});
