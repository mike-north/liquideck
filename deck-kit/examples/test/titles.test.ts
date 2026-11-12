/**
 * A task's title on the cascade's row takes two lines at most, as the design
 * asks: a title two lines hold is shown whole, and a longer one is cut after
 * its second line with `…` rather than shrunk onto a third.
 *
 * A key's first text is its title, drawn from one or two lines of the same
 * text element and read back as one string. The title that is cut ends where
 * two lines of 16 glyphs (a line at the smallest size) end, so a title cut
 * to one line would read differently.
 */
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect } from "vitest";
import deck from "../src/deck.js";
import { focus } from "../src/sources/focus.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { DUE } from "./data.js";
import { MORNING, test } from "./world.js";

/** The first key of the cascade's row 1 once the list of one task past due is laid over it. */
async function titleOf(title: string): Promise<string | undefined> {
  const live = await startDeck(deck, {
    at: MORNING,
    data: [serving(omnifocus, { pastDue: [{ id: "a", title, due: DUE }], dueToday: [], dueSoon: [] }), serving(focus, { endsAt: undefined, pausedLeftMs: undefined, ended: undefined })],
  });
  await live.key(0, 0).tap();
  return live.key(1, 0).texts[0];
}

describe("a task's title on the cascade", () => {
  test("is cut with … after its second line when it needs a third", async () => {
    // Wrapped at 16 glyphs: "Prepare the" / "quarterly" / "planning review".
    expect(await titleOf("Prepare the quarterly planning review")).toBe("Prepare the quarterly…");
  });

  test("is shown whole when two lines hold it", async () => {
    // Two lines hold it at 13 pixels or less: "Send the" / "invoice today".
    expect(await titleOf("Send the invoice today")).toBe("Send the invoice today");
  });

  test("is shown whole when one line holds it", async ({ live }) => {
    await live.key(0, 0).tap();
    expect(live.key(1, 0).texts[0]).toBe("Send the invoice");
  });
});
