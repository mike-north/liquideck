/**
 * The width rule: a line is as wide as the sum of its glyphs' advance
 * widths in Helvetica Bold, in thousandths of the font size, and a glyph
 * the table lacks counts one font size. Every expected width is written by
 * hand from the published metrics, summing the advances named beside it.
 *
 * @see https://github.com/foliojs/pdfkit/blob/master/lib/font/data/Helvetica-Bold.afm (AFM `WX`, the advance width)
 * @see https://unicode.org/reports/tr29/ (a glyph is a grapheme cluster)
 */
import { describe, expect, it } from "vitest";

import { advanceUnits } from "../../src/draw/glyph-widths.js";

describe("advanceUnits", () => {
  it.each([
    // H 722 + e 556 + l 278 + l 278 + o 611
    ["Hello", 2445],
    // (W 944 + M 833) × 3
    ["WMWMWM", 5331],
    // digits 556 × 8 + colon 333 × 2 + space 278
    ["10:40 25:00", 5392],
    // i and l are 278 each, the space too: 11 × 278
    ["illil iliil", 3058],
    // S 667 T 611 A 722 N 722 D 722 U 722 P 667 space 278 N 722 O 778 W 944
    ["STANDUP NOW", 7555],
    // The ellipsis is a full 1000, wider than three full stops (3 × 278)
    ["…", 1000],
    ["", 0],
  ])("sums %j to %i", (text, units) => {
    expect(advanceUnits(text)).toBe(units);
  });

  it.each([["ď", 743], ["ľ", 400], ["ť", 389], ["d\u030C", 743], ["l\u030C", 400], ["t\u030C", 389]])("uses the AFM caron advance for %s", (glyph, units) => {
    expect(advanceUnits(glyph)).toBe(units);
  });

  it.each(["1️⃣", "#️⃣", "©️", "1\u20E3"])("counts emoji presentation %s at least one font size", (glyph) => {
    expect(advanceUnits(glyph)).toBeGreaterThanOrEqual(1000);
  });

  it.each(["a\u20DD", "a\u20DE", "a\u20E0"])("counts an enclosing mark in %s at least one font size", (glyph) => {
    expect(advanceUnits(glyph)).toBeGreaterThanOrEqual(1000);
  });

  it("counts a non-breaking space at the space advance", () => {
    expect(advanceUnits("\u00A0")).toBe(278);
  });

  it("ignores a spacing combining mark after a measured letter", () => {
    // a has advance 556; the spacing mark ः (Unicode Mc) currently adds no advance.
    // Ten base letters therefore total 10 × 556 = 5560, with or without that mark.
    // This pins a limitation of the width rule, not a claim about the mark's rendered width.
    expect(advanceUnits("a".repeat(10))).toBe(5560);
    expect(advanceUnits("aः".repeat(10))).toBe(5560);
  });

  it("counts an accented letter as its base letter", () => {
    // C 722 + a 556 + f 333 + e 556 (é is e with an accent, which adds nothing)
    expect(advanceUnits("Café")).toBe(2167);
    // The same text written with a combining accent after the e
    expect(advanceUnits("Café")).toBe(2167);
  });

  it.each(["→", "⚑", "日", "😀", "🇬🇧", "👍🏽"])("counts the glyph %s, outside the table, one font size wide", (glyph) => {
    expect(advanceUnits(glyph)).toBe(1000);
  });

  it("counts a glyph outside the table once, however many code points it has", () => {
    // Two glyphs: the thumbs-up with its skin tone (two code points) twice.
    expect(advanceUnits("👍🏽👍🏽")).toBe(2000);
  });

  it("counts the glyphs around one outside the table by the table", () => {
    // a 556 + → 1000 + b 611
    expect(advanceUnits("a→b")).toBe(2167);
  });
});
