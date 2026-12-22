/**
 * Tracked reads: a control is drawn again when what its `read` touched
 * changes, and only then; `show` is a pure function of what `read`
 * returned, so it is called again only when that differs by value, however
 * often `read` runs (architecture review, finding 9: a key that reads the
 * clock but shows the hour is drawn once an hour, not eight times a
 * second). The style's look is computed once a frame, again only when what
 * it read changed, and counts as new only when its value is.
 *
 * @see docs/research/paradigm-simplification.md, section 2, decision 7, "Redrawing"
 */
import { describe, expect, it } from "vitest";

import { BEAT_MS, STREAM_DECK_PLUS_XL, at, defineDeck, defineRoles, defineSource, defineStyle, key, mountDeck, page, state } from "../../src/index.js";
import { MONDAY, flush, label, later, onePage, oneKey, recordingWorld, tap } from "./helpers.js";

const tasks = defineSource({ name: "tasks", shape: { count: "integer" }, fetch: () => Promise.resolve({ count: 0 }) });

const mount = (deck: Parameters<typeof mountDeck>[0]) => mountDeck(deck, {  at: MONDAY, world: recordingWorld().world });

describe("tracked reads", () => {
  it("redraws for a distinct class value in UI state even when its fields are equal", () => {
    /** Each instance represents a distinct selection, beyond its count. */
    class Selection {
      readonly count = 1;
    }
    const selected = state({ initial: new Selection(), on: { replace: () => new Selection() } });
    let shown = 0;
    const control = key({ read: (view) => view.state(selected), show: ({ count }) => { shown += 1; return label(String(count)); }, tap: selected.replace() });
    const running = mount(oneKey(control));
    running.key(0, 0);
    const before = shown;
    tap(running, 0, 0);
    expect(running.key(0, 0).texts).toEqual(["1"]);
    expect(shown).toBe(before + 1);
  });

  it("draws a key that reads only data again when the data changes, not when the clock moves", async () => {
    let shown = 0;
    const counted = key({
      read: (view) => view.data(tasks).value?.count,
      show: (count) => {
        shown += 1;
        return label(String(count));
      },
    });
    const recording = recordingWorld();
    const running = mountDeck(oneKey(counted), {  at: MONDAY, world: recording.world });
    recording.answer(tasks, { count: 3 });
    await flush();
    running.key(0, 0);
    const before = shown;
    // The next fetch falls due 30 s after the answer, and stays open.
    running.advanceTo(later(60_000));
    running.key(0, 0);
    expect(shown).toBe(before);
    recording.answer(tasks, { count: 4 });
    await flush();
    expect(running.key(0, 0).texts).toEqual(["4"]);
    expect(shown).toBe(before + 1);
  });

  it("draws a key that reads the clock again on each beat, and not within one", () => {
    let shown = 0;
    const clock = key({
      read: (view) => view.now,
      show: (now) => {
        shown += 1;
        return label(now.toISOString());
      },
    });
    const running = mount(oneKey(clock));
    running.key(0, 0);
    const before = shown;
    running.key(0, 0);
    running.advanceTo(later(BEAT_MS - 1));
    running.key(0, 0);
    expect(shown).toBe(before);
    running.advanceTo(later(BEAT_MS));
    running.key(0, 0);
    expect(shown).toBe(before + 1);
  });

  it("reads a key that reads the clock on each beat, but shows it again only when what read returned differs by value", () => {
    let read = 0;
    let shown = 0;
    const hour = key({
      read: (view) => {
        read += 1;
        return { hour: view.now.getHours(), minute: view.now.getMinutes() };
      },
      show: ({ hour: h, minute }) => {
        shown += 1;
        return label(`${String(h)}:${String(minute)}`);
      },
    });
    const running = mount(oneKey(hour));
    const [readBefore, shownBefore] = [read, shown];
    for (let beat = 1; beat <= 8; beat += 1) {
      running.advanceTo(later(beat * BEAT_MS));
      running.key(0, 0);
    }
    expect(read).toBe(readBefore + 8);
    expect(shown).toBe(shownBefore);
    running.advanceTo(later(60_000));
    expect(running.key(0, 0).texts).toEqual(["10:41"]);
    expect(shown).toBe(shownBefore + 1);
  });

  it("draws a key that reads UI state again when that state changes, and not when another does", () => {
    let shown = 0;
    const mine = state({ initial: 0, on: { up: (n: number) => n + 1 } });
    const other = state({ initial: 0, on: { up: (n: number) => n + 1 } });
    const reads = key({
      read: (view) => view.state(mine),
      show: (n) => {
        shown += 1;
        return label(String(n));
      },
    });
    const running = mount(onePage(at(0, 0, reads), at(0, 1, key({ show: () => null, tap: other.up() })), at(0, 2, key({ show: () => null, tap: mine.up() }))));
    running.key(0, 0);
    const before = shown;
    tap(running, 0, 1);
    running.key(0, 0);
    expect(shown).toBe(before);
    tap(running, 0, 2);
    expect(running.key(0, 0).texts).toEqual(["1"]);
    expect(shown).toBe(before + 1);
  });

  it("computes the style's look once while what it read is unchanged, however many keys it restyles", () => {
    let looks = 0;
    const roles = defineRoles("plain");
    const style = defineStyle(roles, {
      look: (view) => {
        looks += 1;
        return view.page;
      },
      key: (tree) => tree,
    });
    const keys = [0, 1, 2].map((column) => at(0, column, key({ role: roles.plain, show: () => label(String(column)) })));
    const running = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", keys)], style }));
    const before = looks;
    for (const column of [0, 1, 2]) running.key(0, column);
    expect(looks).toBe(before);
  });

  it("reads the authored style at the point of drawing and again when obtaining the look", () => {
    const calls: string[] = [];
    const roles = defineRoles("plain");
    const applies = defineStyle(roles, {
      look: () => "first look",
      key: (_tree, _role, look) => {
        calls.push(`apply ${look}`);
        return label(look);
      },
    });
    const suppliesLook = defineStyle(roles, {
      look: () => {
        calls.push("look");
        return "second look";
      },
      key: (tree) => tree,
    });
    let reads = 0;
    const running = mount(defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("p", [at(0, 0, key({ show: () => {
        calls.push("show");
        return label("key");
      } }))])],
      get style() {
        calls.push("style");
        reads += 1;
        return (reads - 1) % 4 < 2 ? applies : suppliesLook;
      },
    }));

    expect(calls).toEqual(["show", "style", "style", "style", "style", "look", "apply second look"]);
    expect(running.key(0, 0).texts).toEqual(["second look"]);
    expect(calls.slice(7)).toEqual(["style", "style", "style", "style"]);
  });

  it("restyles a key only when the look differs by value, though the look reads the clock", () => {
    let styled = 0;
    const roles = defineRoles("plain");
    const style = defineStyle(roles, {
      look: (view) => ({ hour: view.now.getHours() }),
      key: (tree) => {
        styled += 1;
        return tree;
      },
    });
    const running = mount(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, key({ role: roles.plain, show: () => label("x") }))])], style }));
    running.key(0, 0);
    const before = styled;
    running.advanceTo(later(10 * BEAT_MS));
    running.key(0, 0);
    expect(styled).toBe(before);
    running.advanceTo(later(60 * 60_000));
    running.key(0, 0);
    expect(styled).toBe(before + 1);
  });
});
