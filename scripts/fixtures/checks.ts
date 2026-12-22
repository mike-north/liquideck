/**
 * The four checks a scenario runs on a changed work copy.
 *
 * Each check judges one thing and returns a {@link CheckResult} whose message
 * starts with the check's name, so a report says which check failed without
 * reading further. The checks are independent: every one runs even when an
 * earlier one failed, so a report (and an eval) sees every verdict.
 *
 * - `diff-in-scope`: every path the change touched is allowed by the scenario.
 * - `places`: every module under `src/` is in its place and no import
 *   crosses a rule between places, by the framework's own check
 *   (`checkPlaces` from `@liquideck/testing`).
 * - `keys`: the deck, started headless on the project's own test deck, has
 *   exactly the expected keys on the page it starts on, and each shows and
 *   fires what the scenario expects after the given events.
 * - `tests`: the project type-checks and its tests pass.
 *
 * Deterministic by construction: a key's look is compared through its
 * projection, field by field, and only the fields the scenario states; the
 * actions fired are compared as the test deck records them, as JSON; the
 * deck starts at a fixed time and is served only the data the scenario
 * gives; the diff is computed before anything is built; the places check
 * reads the sources and nothing else.
 */

import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { checkPlaces, formatPlaceViolation } from "@liquideck/testing";

import { DECK_AT, PAGE, firedJson, projectionJson } from "./deck.ts";
import type { LoadedDeck, RuntimeTestDeck } from "./deck.ts";
import type { ProjectRunner } from "./project-runner.ts";
import { isAllowedPath, slotName } from "./scenario.ts";
import type { ExpectedKey, ExpectedShow, ScenarioEvent } from "./scenario.ts";
import type { ChangedPaths } from "./workdir.ts";

/** The names of the checks, in the order a report lists them. */
export const CHECK_NAMES = ["diff-in-scope", "places", "keys", "tests"] as const;

/** One of the checks. */
export type CheckName = (typeof CHECK_NAMES)[number];

/**
 * The verdict of one check.
 */
export interface CheckResult {
  /** Which check this is. */
  readonly check: CheckName;
  /** Whether the check passed. */
  readonly ok: boolean;
  /**
   * What happened, starting with the check's name: what passed, or what was
   * expected and what was found.
   */
  readonly message: string;
}

/** The last lines of a command's output, for a failure message. */
function tail(output: string, lines = 40): string {
  return output.trim().split("\n").slice(-lines).join("\n");
}

/**
 * Check that the change stayed within the scenario's allowed paths.
 *
 * @param changes - What the diff found.
 * @param allowedPaths - The scenario's allowed paths.
 * @returns The verdict, listing the touched paths or the offending ones.
 */
export function checkDiffInScope(changes: ChangedPaths, allowedPaths: readonly string[]): CheckResult {
  const touched = [...changes.added, ...changes.modified, ...changes.deleted].sort((a, b) => a.localeCompare(b));
  const outside = touched.filter((path) => !isAllowedPath(path, allowedPaths));
  if (outside.length > 0) {
    return {
      check: "diff-in-scope",
      ok: false,
      message: `diff-in-scope: the change touched ${outside.map((p) => JSON.stringify(p)).join(", ")}, outside the allowed paths ${allowedPaths.map((p) => JSON.stringify(p)).join(", ")}.`,
    };
  }
  const summary = [
    changes.added.length > 0 ? `added ${changes.added.join(", ")}` : undefined,
    changes.modified.length > 0 ? `modified ${changes.modified.join(", ")}` : undefined,
    changes.deleted.length > 0 ? `deleted ${changes.deleted.join(", ")}` : undefined,
  ].filter((part) => part !== undefined);
  return {
    check: "diff-in-scope",
    ok: true,
    message: `diff-in-scope: ${String(touched.length)} file(s) changed, all within the allowed paths${summary.length > 0 ? ` (${summary.join("; ")})` : ""}.`,
  };
}

/**
 * Check that the project keeps to its places.
 *
 * Runs the framework's own check (`checkPlaces` from `@liquideck/testing`,
 * the same check the project's `check:places` script runs) on the work
 * copy's `src/`. A failure's message is one `places: N violation(s):` line
 * followed by one line per violation, formatted by `formatPlaceViolation`:
 * the file and line, what was found, the rule and where the thing belongs.
 *
 * @param workdir - The work copy, after the change.
 * @returns The verdict.
 */
export async function checkProjectPlaces(workdir: string): Promise<CheckResult> {
  let violations;
  try {
    violations = await checkPlaces(workdir);
  } catch (error: unknown) {
    return { check: "places", ok: false, message: `places: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (violations.length > 0) {
    return { check: "places", ok: false, message: `places: ${String(violations.length)} violation(s):\n${violations.map(formatPlaceViolation).join("\n")}` };
  }
  return { check: "places", ok: true, message: "places: every module under src/ is in its place and no import crosses a rule between places." };
}

/**
 * What a key shows, as the scenario would write it: `null` for a blank key,
 * otherwise its projection.
 */
function lookOf(loaded: LoadedDeck, live: RuntimeTestDeck, slot: { row: number; column: number }): ExpectedShow {
  const tree = live.key(slot.row, slot.column).shows;
  return tree === null ? null : projectionJson(loaded.projectTree(tree));
}

/** Whether a look is what a scenario expects: both blank, or every field the scenario states equal. */
export function looksAsExpected(actual: ExpectedShow, expected: ExpectedShow): boolean {
  if (expected === null || actual === null) {
    return expected === actual;
  }
  return Object.entries(expected).every(([field, value]) => isDeepStrictEqual((actual as Record<string, unknown>)[field], value));
}

/** Deliver one scenario event to a started deck. */
async function deliver(loaded: LoadedDeck, live: RuntimeTestDeck, slot: { row: number; column: number }, event: ScenarioEvent): Promise<void> {
  switch (event.type) {
    case "tap":
    case "hold":
      await live.key(slot.row, slot.column)[event.type]();
      return;
    case "serve":
    case "fail": {
      const source = loaded.sources.find((each) => each.name === event.source);
      if (source === undefined) {
        throw new Error(`the project defines no source named ${JSON.stringify(event.source)}; it defines ${loaded.sources.map((each) => JSON.stringify(each.name)).join(", ") || "none"}`);
      }
      if (event.type === "serve") {
        await live.serve(source, event.data);
      } else {
        await live.fail(source, event.message);
      }
      // A scenario's event is what the source reports now: the deck sees it at its next fetch, which a replug starts without moving the clock.
      await live.replug();
    }
  }
}

/**
 * Check that the deck has exactly the expected keys and that each shows and
 * fires what the scenario expects.
 *
 * The deck is started on the project's own test deck at a fixed time with no
 * data, and every key on the page it starts on that is not expected must be
 * blank. Each expected key is then judged on a deck of its own, started the
 * same way: its look at the start and after each event, then every action
 * fired.
 *
 * @param loaded - The changed project's deck and runtime.
 * @param keys - What the scenario expects of each key.
 * @returns The verdict, naming the first slot and step that differ.
 */
export async function checkKeys(loaded: LoadedDeck, keys: readonly ExpectedKey[]): Promise<CheckResult> {
  const fail = (problem: string): CheckResult => ({ check: "keys", ok: false, message: `keys: ${problem}` });
  const expected = new Set(keys.map((key) => slotName(key.slot)));
  const started = await loaded.startDeck(loaded.deck, { at: DECK_AT });
  const extra: string[] = [];
  for (let row = 0; row < PAGE.rows; row++) {
    for (let column = 0; column < PAGE.columns; column++) {
      if (!expected.has(slotName({ row, column })) && started.key(row, column).shows !== null) {
        extra.push(`${slotName({ row, column })} (${JSON.stringify(started.key(row, column).texts)})`);
      }
    }
  }
  if (extra.length > 0) {
    return fail(`the ${started.page} page, where the deck starts, should have keys only at ${[...expected].join("; ")}, but also shows a key at ${extra.join("; ")}.`);
  }
  let compared = 0;
  for (const key of keys) {
    const live = await loaded.startDeck(loaded.deck, { at: DECK_AT });
    for (const [step, want] of key.shows.entries()) {
      if (step > 0) {
        const event = key.events[step - 1];
        if (event !== undefined) {
          try {
            await deliver(loaded, live, key.slot, event);
          } catch (error: unknown) {
            return fail(`slot ${slotName(key.slot)}: event ${String(step)} (${JSON.stringify(event)}) could not be delivered: ${error instanceof Error ? error.message : String(error)}.`);
          }
        }
      }
      const look = lookOf(loaded, live, key.slot);
      compared += 1;
      if (!looksAsExpected(look, want)) {
        const when = step === 0 ? "when the deck starts" : `after event ${String(step)} (${JSON.stringify(key.events[step - 1])})`;
        return fail(`slot ${slotName(key.slot)} ${when} should show ${JSON.stringify(want)} but shows ${JSON.stringify(look)}.`);
      }
    }
    const fired = live.fired.map(firedJson);
    if (!isDeepStrictEqual(fired, key.fired.map(firedJson))) {
      return fail(`slot ${slotName(key.slot)} should fire ${JSON.stringify(key.fired)} over its events but fired ${JSON.stringify(fired)}.`);
    }
  }
  return { check: "keys", ok: true, message: `keys: ${String(keys.length)} key(s) where expected, ${String(compared)} look(s) as expected, and each fired what it should.` };
}

/**
 * Check that the project type-checks and its tests pass.
 *
 * Runs the project's `tsc -p tsconfig.json` and `vitest run`, the same
 * commands its `check:types` and `test` scripts run, inside the project. Both
 * come from the project's own `node_modules`, so both are the project's code,
 * and both run through the runner (see `./project-runner.ts`).
 *
 * @param runner - Runs the project's code.
 * @returns The verdict, with the tail of the failing tool's output.
 */
export async function checkTests(runner: ProjectRunner): Promise<CheckResult> {
  const workdir = runner.project;
  const tsc = join(workdir, "node_modules", "typescript", "bin", "tsc");
  const typed = await runner.node([tsc, "-p", "tsconfig.json"]);
  if (!typed.ok) {
    return { check: "tests", ok: false, message: `tests: tsc -p tsconfig.json failed:\n${tail(typed.output)}` };
  }
  const vitest = join(workdir, "node_modules", "vitest", "vitest.mjs");
  const tested = await runner.node([vitest, "run"]);
  if (!tested.ok) {
    return { check: "tests", ok: false, message: `tests: vitest run failed:\n${tail(tested.output)}` };
  }
  return { check: "tests", ok: true, message: "tests: tsc and vitest passed." };
}
