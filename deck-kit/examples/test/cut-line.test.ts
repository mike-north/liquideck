/**
 * `cutLine` keeps a custom line within its width using Helvetica Bold advances,
 * and returns text that fits as written, less trailing whitespace. This is the
 * example `draw-a-key` shows. Advances are in thousandths of the font size:
 * P 667, o 611, l 278, i 278, s 556, h 611, c 556, p 611, e 556, r 389,
 * space 278 and … 1000.
 *
 * @see https://github.com/foliojs/pdfkit/blob/master/lib/font/data/Helvetica-Bold.afm (AFM `WX`, the advance width)
 */
import { cutLine } from "@liquideck/core";
import { describe, expect, it } from "vitest";

describe("cutLine", () => {
  it("cuts a title to the width left with …", () => {
    // 100 px at 16 is 6250 units. "Polish" = 667 + 611 + 278 + 278 + 556 + 611 = 3001.
    // " cop" adds 278 + 556 + 611 + 611 = 2056: with …, 3001 + 2056 + 1000 = 6057 ≤ 6250.
    // The next p (611) would make 6668, so the cut stops before it.
    expect(cutLine("Polish copper lamps tonight", { width: 100, fontSize: 16 })).toBe("Polish cop…");
  });

  it("returns a title that fits as it was written", () => {
    // "Polish" is 3001 units: 3001 × 16 / 1000 = 48.016 px, within 100.
    expect(cutLine("Polish", { width: 100, fontSize: 16 })).toBe("Polish");
  });
});
