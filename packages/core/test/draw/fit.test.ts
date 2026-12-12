/**
 * Text fitting: the largest font size at which the text wraps at spaces
 * onto the lines allowed, else the smallest size with the text cut by `…`.
 * A line's width is the sum of its glyphs' Helvetica Bold advances (see
 * glyph-widths.test.ts), so every expected value here is worked out by
 * hand from the published widths, in thousandths of the font size:
 * width = units × size / 1000, and lines in a height
 * = floor((height − size) / (1.2 × size)) + 1.
 *
 * @see https://github.com/foliojs/pdfkit/blob/master/lib/font/data/Helvetica-Bold.afm (AFM `WX`, the advance width)
 * @see https://unicode.org/reports/tr29/ (a glyph is a grapheme cluster)
 */
import { describe, expect, it } from "vitest";

import { cutLine, fitText, lineSize } from "../../src/draw/fit.js";

describe("fitText", () => {
  it("keeps a short word on one line at the largest size", () => {
    // Done: D 722 + o 611 + n 611 + e 556 = 2500, so 80 px at 32 ≤ 121.
    expect(fitText("Done", { width: 121, height: 120, maxLines: 3, maxSize: 32, minSize: 12 })).toEqual({ lines: ["Done"], fontSize: 32 });
  });

  it("shrinks until the longest word fits, then wraps at spaces", () => {
    // application: a 556 p 611 p 611 l 278 i 278 c 556 a 556 t 333 i 278 o 611 n 611 = 5279,
    // so it fits 121 px up to floor(121000 / 5279) = 22. At 22 "Renew passport"
    // (3223 + 278 + 4223 = 7724 → 170 px) does not fit a line, so each word has
    // one, and 95 px holds floor((95 − 22) / 26.4) + 1 = 3 lines.
    expect(fitText("Renew passport application", { width: 121, height: 95, maxLines: 3, maxSize: 32, minSize: 12 })).toEqual({
      lines: ["Renew", "passport", "application"],
      fontSize: 22,
    });
  });

  it("puts words on one line while they fit", () => {
    // At 30: "Go to" = G 778 + o 611 + space 278 + t 333 + o 611 = 2611 → 78.3 px,
    // but "Go to bed" adds 278 + b 611 + e 556 + d 611 = 4667 → 140.0 px > 121.
    expect(fitText("Go to bed", { width: 121, height: 120, maxLines: 2, maxSize: 30, minSize: 12 })).toEqual({ lines: ["Go to", "bed"], fontSize: 30 });
  });

  it("starts a new line at a newline the author wrote", () => {
    expect(fitText("desk\nwarm", { width: 121, height: 40, maxLines: 2, maxSize: 16, minSize: 10 }).lines).toEqual(["desk", "warm"]);
  });

  it("cuts after the last line allowed, ending it in …, when even the smallest size needs more lines", () => {
    // 60 px at 12 is 5000 units. one two = 1778 + 278 + 1722 = 3778; adding three (2445)
    // makes 6501, so "three" starts line 2 and takes "four" (2445 + 278 + 1944 = 4667);
    // "five" would be line 3. Line 2 kept: with … it is 5667 > 5000, so it is cut
    // to the longest prefix with … in 5000: "three fo" = 3667, + 1000 = 4667 (one more glyph, u, gives 5278).
    expect(fitText("one two three four five", { width: 60, height: 100, maxLines: 2, maxSize: 12, minSize: 12 })).toEqual({
      lines: ["one two", "three fo…"],
      fontSize: 12,
    });
  });

  it("cuts the last line to make room for … when it is already full", () => {
    // 5000 units a line at 12. abcdefgh = 556 + 611 + 556 + 611 + 556 + 333 + 611 + 611 = 4445 fits,
    // but with … it is 5445; "abcdefg" + … = 3834 + 1000 = 4834 does.
    expect(fitText("abcdefgh ijk", { width: 60, height: 12, maxLines: 1, maxSize: 12, minSize: 12 }).lines).toEqual(["abcdefg…"]);
  });

  it("cuts a word too long for a line at the smallest size, rather than breaking it", () => {
    // Superca = S 667 + u 611 + p 611 + e 556 + r 389 + c 556 + a 556 = 3946; + … = 4946 ≤ 5000.
    // One more glyph (l, 278) makes 5224.
    expect(fitText("Supercalifragilistic", { width: 60, height: 12, maxLines: 1, maxSize: 12, minSize: 12 }).lines).toEqual(["Superca…"]);
  });

  it("counts an emoji as one glyph a font size wide", () => {
    // Two glyphs outside the table are 2000 units: 60 px at 30 ≤ 70.
    expect(fitText("👍🏽👍🏽", { width: 70, height: 40, maxLines: 1, maxSize: 30, minSize: 10 })).toEqual({ lines: ["👍🏽👍🏽"], fontSize: 30 });
    // At 40 px wide the largest size that fits is 20: 2 × 20 = 40.
    expect(fitText("👍🏽👍🏽", { width: 40, height: 40, maxLines: 1, maxSize: 30, minSize: 10 })).toEqual({ lines: ["👍🏽👍🏽"], fontSize: 20 });
  });

  it("fits empty text as one empty line", () => {
    expect(fitText("", { width: 100, height: 40, maxLines: 2, maxSize: 20, minSize: 10 })).toEqual({ lines: [""], fontSize: 20 });
  });
});

describe("cutLine and lineSize", () => {
  it.each([-1, NaN, Infinity, -Infinity])("refuses an invalid width %s, including for empty text", (width) => {
    expect(() => cutLine("Title", { width, fontSize: 16 })).toThrow(RangeError);
    expect(() => cutLine("", { width, fontSize: 16 })).toThrow(RangeError);
  });

  it.each([0, -1, NaN, Infinity, -Infinity])("refuses an invalid font size %s, including for empty text", (fontSize) => {
    expect(() => cutLine("Title", { width: 176, fontSize })).toThrow(RangeError);
    expect(() => cutLine("", { width: 176, fontSize })).toThrow(RangeError);
  });

  it("accepts zero width, keeping empty text and marking nonempty text with …", () => {
    expect(cutLine("", { width: 0, fontSize: 16 })).toBe("");
    expect(cutLine("Title", { width: 0, fontSize: 16 })).toBe("…");
  });

  it("keeps an exact fit when the available width rounds down in floating point", () => {
    // The arrow is one font size wide. The last fifth of an 80 px box is
    // 16 px, but computing it from the occupied fraction gives slightly less.
    const width = 80 * (1 - 0.8);
    expect(width).toBeLessThan(16);
    expect(lineSize("→", width, 20, 12)).toBe(16);
    expect(cutLine("→", { width, fontSize: 16 })).toBe("→");

    // Give up a real fraction of a pixel and the line must shrink or be cut.
    expect(lineSize("→", 15.99, 20, 12)).toBe(15);
    expect(cutLine("→", { width: 15.99, fontSize: 16 })).toBe("…");
  });

  it("sizes one line to its width, within the bounds", () => {
    // "bright 80": b 611 + r 389 + i 278 + g 611 + h 611 + t 333 + space 278 + 8 556 + 0 556 = 4223;
    // 176000 / 4223 = 41.7 → 41, capped at the largest size.
    expect(lineSize("bright 80", 176, 30, 12)).toBe(30);
    expect(lineSize("bright 80", 176, 40, 12)).toBe(40);
    expect(lineSize("bright 80", 176, 50, 12)).toBe(41);
    // 13227 units: 176000 / 13227 = 13.3 → 13.
    expect(lineSize("a very long strip line indeed", 176, 40, 12)).toBe(13);
    expect(lineSize("a very long strip line indeed", 176, 40, 14)).toBe(14);
  });

  it("keeps spacing marks uncut when only their base letters fill the measured width", () => {
    // Ten a advances are 10 × 556 = 5560 units: 5560 × 16 / 1000 = 88.96 px.
    // The Mc mark ः adds no measured width, even though it can occupy space when rendered.
    const marked = "aः".repeat(10);
    expect(cutLine("a".repeat(10), { width: 88.96, fontSize: 16 })).toBe("a".repeat(10));
    expect(cutLine(marked, { width: 88.96, fontSize: 16 })).toBe(marked);
    // At 88.95 px the base letters no longer fit. Eight plus … are 8 × 556 + 1000 = 5448;
    // nine plus … are 6004, above the line's 5559.375 units, so eight marked letters remain.
    expect(cutLine(marked, { width: 88.95, fontSize: 16 })).toBe(`${"aः".repeat(8)}…`);
  });

  it("cuts a line too long at its size", () => {
    // At 14, 176 px is 12571 units; the line is 13227. Its prefix "a very long strip line ind"
    // is 11504, and with … 12504 ≤ 12571 (one more glyph, e, gives 13060).
    expect(cutLine("a very long strip line indeed", { width: 176, fontSize: 14 })).toBe("a very long strip line ind…");
  });

  it("leaves a line that fits as it was written", () => {
    expect(cutLine("short", { width: 176, fontSize: 14 })).toBe("short");
    // Fits at 13 (13227 × 13 / 1000 = 171.9 px), cut at 14.
    expect(cutLine("a very long strip line indeed", { width: 176, fontSize: 13 })).toBe("a very long strip line indeed");
  });

  it("cuts a line to just …, never to nothing, when not even one glyph fits", () => {
    expect(cutLine("Wide", { width: 5, fontSize: 20 })).toBe("…");
  });

  it("trims trailing space before deciding if the line fits", () => {
    expect(cutLine("abc ", { width: 2001, fontSize: 1000 })).toBe("abc");
  });

  it("cuts six keycap emoji by their emoji width", () => {
    expect(cutLine("1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣", { width: 60, fontSize: 16 })).toBe("1️⃣2️⃣…");
  });

  it.each(["👍🏽", "🇬🇧", "é"])("keeps %s whole when cutting between glyphs", (glyph) => {
    expect(cutLine(`${glyph}WW`, { width: 2000, fontSize: 1000 })).toBe(`${glyph}…`);
  });

  it("cuts by a glyph outside the table counting one font size", () => {
    // Each → is 20 px at 20; 50 px holds two of them, but … is 20 too, so one → then ….
    expect(cutLine("→→→", { width: 50, fontSize: 20 })).toBe("→…");
  });
});
