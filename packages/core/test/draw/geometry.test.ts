/**
 * A mounted deck lays out, sizes its parts and frames its pictures from the
 * device it was defined for, not from one model. There is one device in the
 * facts table today, so the table is replaced with a made-up keys-only
 * 72-pixel device for the decks that ask for it.
 */
import { describe, expect, it, vi } from "vitest";

import { at, key, mountDeck, page, defineDeck, STREAM_DECK_PLUS_XL, liveWorld, noSecrets, container, type MountedDeck, type Deck } from "../../src/index.js";
import { Words, keySvg } from "../../src/draw/index.js";

const model = vi.hoisted(() => ({ small: false }));

vi.mock("../../src/device.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/device.js")>();
  return {
    ...original,
    deviceFacts: (type: typeof original.STREAM_DECK_PLUS_XL) => {
      const facts = original.deviceFacts(type);
      return model.small ? { ...facts, keys: { columns: 5, rows: 3 }, keyImageSize: 72 } : facts;
    },
  };
});

const AT = new Date("2026-01-05T09:00:00Z");

function deckFor(small: boolean, column = 0, show = () => Words({ text: "Go" })): Deck {
  model.small = small;
  try {
    return defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("home", [at(0, column, key({ show }))])],
    });
  } finally {
    model.small = false;
  }
}

function mount(deck: Deck): MountedDeck {
  return mountDeck(deck, { at: AT, world: liveWorld({ secrets: noSecrets }), log: () => undefined });
}

/** The SVG of each key image in the first frame, by place. */
function images(running: MountedDeck): Map<string, string> {
  return new Map(running.frame().changed.map(({ control, image }) => [
    control.kind === "key" ? `${String(control.row)},${String(control.column)}` : `slice ${String(control.dial)}`,
    Buffer.from(image.slice(image.indexOf(",") + 1), "base64").toString("utf8"),
  ]));
}

describe("a deck's drawing sizes", () => {
  it("are its own device's, beside a mounted deck for another", () => {
    const small = mount(deckFor(true));
    const large = mount(deckFor(false));
    const smallImages = images(small);
    const largeImages = images(large);
    expect(smallImages.size).toBe(15);
    expect(largeImages.size).toBe(36);
    expect(smallImages.get("0,0")).toContain('width="72" height="72"');
    expect(smallImages.get("0,0")).toContain('x="36"');
    expect(largeImages.get("0,0")).toContain('width="144" height="144"');
    expect(largeImages.get("0,0")).toContain('x="72"');
    small.stop();
    large.stop();
  });

  it("bound placement by its own grid", () => {
    expect(() => mount(deckFor(true, 5))).toThrow("3 rows and 5 columns");
    mount(deckFor(false, 5)).stop();
  });

  it("size a part a container factory builds", () => {
    model.small = true;
    const deck = defineDeck({
      device: STREAM_DECK_PLUS_XL,
      pages: [page("home", [at(0, 0, container({
        area: { rows: 1, columns: 1 },
        shows: () => "only",
        content: () => {
          const built = Words({ text: "Go" });
          return [key({ show: () => built })];
        },
      }))])],
    });
    model.small = false;
    const running = mount(deck);
    expect(images(running).get("0,0")).toContain('x="36"');
    running.stop();
  });

  it("are put back after a mount whose drawing throws", () => {
    expect(() => mount(deckFor(true, 0, () => {
      throw new Error("draw failed");
    }))).toThrow("draw failed");
    expect(keySvg(Words({ text: "Go" }))).toContain('x="72"');
  });

  it("leave a picture drawn outside a deck on the 144-pixel canvas", () => {
    expect(keySvg(null)).toContain('width="144" height="144"');
  });
});
