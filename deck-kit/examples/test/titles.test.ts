/**
 * A task's title on the cascade's row takes two lines at most, as the design
 * asks: a title two lines hold is shown whole, and a longer one is cut after
 * its second line with `…` rather than shrunk onto a third.
 *
 * A key's first text is its title, drawn from one or two lines of the same
 * text element and read back as one string. A line is 120.96 px, so at the
 * smallest size (12) it holds 10080 thousandths of the font size in
 * Helvetica Bold's glyph widths. The title that is cut ends where two such
 * lines end, so a title cut to one line would read differently.
 *
 * @see https://github.com/foliojs/pdfkit/blob/master/lib/font/data/Helvetica-Bold.afm (AFM `WX`, the advance width)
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
    // Widths: Prepare 3724, the 1500, quarterly 4279, planning 4167, review 3113, for 1333, space 278.
    // At 12 the lines are "Prepare the quarterly" (10059 ≤ 10080), "planning review for" (9169) and "the board".
    // Two are allowed, and the second plus … is 10169 > 10080, so it is cut to
    // "planning review fo" (8780) and …. At 13 a line holds only 9304, which needs at least three lines.
    expect(await titleOf("Prepare the quarterly planning review for the board")).toBe("Prepare the quarterly planning review fo…");
  });

  test("is shown whole when two lines hold it", async () => {
    // Widths: Send 2445, the 1500, invoice 3446, today 2667. At 18 a line holds 6720:
    // "Send the" | "invoice today" (6391). At 19 it holds 6366 and the second line no longer fits.
    expect(await titleOf("Send the invoice today")).toBe("Send the invoice today");
  });

  test("is shown whole when one line holds it", async ({ live }) => {
    await live.key(0, 0).tap();
    expect(live.key(1, 0).texts[0]).toBe("Send the invoice");
  });
});
