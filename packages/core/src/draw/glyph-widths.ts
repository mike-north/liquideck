/*!
 * Source of the widths: the `WX` advance widths of `Helvetica-Bold.afm`,
 * from Adobe's Core 14 PostScript AFM files (Adobe Systems Incorporated,
 * 1997, version 002.000). Obtained from the copy of that file in the
 * PDFKit repository (github.com/foliojs/pdfkit,
 * `lib/font/data/Helvetica-Bold.afm`, MIT-licensed), which carries Adobe's
 * unmodified file. Only the widths of the glyphs below were taken, as a
 * table keyed by character instead of by glyph name; this file is a
 * modification of the AFM's data and is noted as one here.
 *
 * The source AFM's notices, verbatim:
 * Comment Copyright (c) 1985, 1987, 1989, 1990, 1997 Adobe Systems Incorporated.  All Rights Reserved.
 * Notice Copyright (c) 1985, 1987, 1989, 1990, 1997 Adobe Systems Incorporated.  All Rights Reserved.Helvetica is a trademark of Linotype-Hell AG and/or its subsidiaries.
 *
 * Licence of the metrics (the Adobe AFM licence, SPDX `APAFML`), verbatim:
 *
 *   Copyright (c) 1985, 1987, 1989, 1990, 1991, 1992, 1993, 1997 Adobe
 *   Systems Incorporated. All Rights Reserved.
 *
 *   This file and the 14 PostScript(R) AFM files it accompanies may be used,
 *   copied, and distributed for any purpose and without charge, with or
 *   without modification, provided that all copyright notices are retained;
 *   that the AFM files are not distributed without this file; that all
 *   modifications to this file or any of the AFM files are prominently noted
 *   in the modified file(s); and that this paragraph is not modified. Adobe
 *   Systems has no responsibility or obligation to support the use of the AFM
 *   files.
 *
 * Helvetica is a trademark of Linotype-Hell AG and/or its subsidiaries.
 *
 * @see https://spdx.org/licenses/APAFML.html
 */

/**
 * The width of text, by the advance width of each glyph in Helvetica Bold:
 * the face the SVG names first (`Helvetica, Arial, sans-serif`). Arial Bold
 * has the same advances glyph for glyph. A headless deck, the simulator and
 * the plugin have no fonts to measure with, so the widths are code, and a
 * test, the simulator and the plugin all fit text to the same lines.
 *
 * A glyph is a user-perceived character (a grapheme cluster). An accented
 * letter counts as its base letter, except ď, ľ and ť, which have their
 * own advances in Helvetica Bold. A glyph the table lacks (an emoji, a flag, a
 * CJK character, `→`) counts one font size wide, which over-estimates but
 * never under-estimates the glyphs measured. Kerning only narrows a line, so
 * a sum of advances never under-estimates a kerned line.
 *
 */

/**
 * Advance widths in Helvetica Bold, in thousandths of the font size, by
 * character: printable ASCII, the Latin-1 letters and symbols, and the
 * punctuation decks use (`…`, `—`, `–`, `‘`, `’`, `“`, `”`, `•`, `€`).
 * The comment beside each is the AFM's glyph name.
 */
const ADVANCES: ReadonlyMap<string, number> = new Map<string, number>([
  [" ", 278], // space
  ["\u00A0", 278], // non-breaking space uses the space advance
  ["!", 333], // exclam
  ["\"", 474], // quotedbl
  ["#", 556], // numbersign
  ["$", 556], // dollar
  ["%", 889], // percent
  ["&", 722], // ampersand
  ["'", 238], // quotesingle
  ["(", 333], // parenleft
  [")", 333], // parenright
  ["*", 389], // asterisk
  ["+", 584], // plus
  [",", 278], // comma
  ["-", 333], // hyphen
  [".", 278], // period
  ["/", 278], // slash
  ["0", 556], // zero
  ["1", 556], // one
  ["2", 556], // two
  ["3", 556], // three
  ["4", 556], // four
  ["5", 556], // five
  ["6", 556], // six
  ["7", 556], // seven
  ["8", 556], // eight
  ["9", 556], // nine
  [":", 333], // colon
  [";", 333], // semicolon
  ["<", 584], // less
  ["=", 584], // equal
  [">", 584], // greater
  ["?", 611], // question
  ["@", 975], // at
  ["A", 722], // A
  ["B", 722], // B
  ["C", 722], // C
  ["D", 722], // D
  ["E", 667], // E
  ["F", 611], // F
  ["G", 778], // G
  ["H", 722], // H
  ["I", 278], // I
  ["J", 556], // J
  ["K", 722], // K
  ["L", 611], // L
  ["M", 833], // M
  ["N", 722], // N
  ["O", 778], // O
  ["P", 667], // P
  ["Q", 778], // Q
  ["R", 722], // R
  ["S", 667], // S
  ["T", 611], // T
  ["U", 722], // U
  ["V", 667], // V
  ["W", 944], // W
  ["X", 667], // X
  ["Y", 667], // Y
  ["Z", 611], // Z
  ["[", 333], // bracketleft
  ["\\", 278], // backslash
  ["]", 333], // bracketright
  ["^", 584], // asciicircum
  ["_", 556], // underscore
  ["`", 333], // grave
  ["a", 556], // a
  ["b", 611], // b
  ["c", 556], // c
  ["d", 611], // d
  ["e", 556], // e
  ["f", 333], // f
  ["g", 611], // g
  ["h", 611], // h
  ["i", 278], // i
  ["j", 278], // j
  ["k", 556], // k
  ["l", 278], // l
  ["m", 889], // m
  ["n", 611], // n
  ["o", 611], // o
  ["p", 611], // p
  ["q", 611], // q
  ["r", 389], // r
  ["s", 556], // s
  ["t", 333], // t
  ["u", 611], // u
  ["v", 556], // v
  ["w", 778], // w
  ["x", 556], // x
  ["y", 556], // y
  ["z", 500], // z
  ["{", 389], // braceleft
  ["|", 280], // bar
  ["}", 389], // braceright
  ["~", 584], // asciitilde
  ["¡", 333], // exclamdown
  ["¢", 556], // cent
  ["£", 556], // sterling
  ["¤", 556], // currency
  ["¥", 556], // yen
  ["¦", 280], // brokenbar
  ["§", 556], // section
  ["¨", 333], // dieresis
  ["©", 737], // copyright
  ["ª", 370], // ordfeminine
  ["«", 556], // guillemotleft
  ["¬", 584], // logicalnot
  ["®", 737], // registered
  ["¯", 333], // macron
  ["°", 400], // degree
  ["±", 584], // plusminus
  ["²", 333], // twosuperior
  ["³", 333], // threesuperior
  ["´", 333], // acute
  ["µ", 611], // mu
  ["¶", 556], // paragraph
  ["·", 278], // periodcentered
  ["¸", 333], // cedilla
  ["¹", 333], // onesuperior
  ["º", 365], // ordmasculine
  ["»", 556], // guillemotright
  ["¼", 834], // onequarter
  ["½", 834], // onehalf
  ["¾", 834], // threequarters
  ["¿", 611], // questiondown
  ["Æ", 1000], // AE
  ["Ð", 722], // Eth
  ["×", 584], // multiply
  ["Ø", 778], // Oslash
  ["Þ", 667], // Thorn
  ["ß", 611], // germandbls
  ["æ", 889], // ae
  ["ð", 611], // eth
  ["÷", 584], // divide
  ["ø", 611], // oslash
  ["þ", 611], // thorn
  ["ď", 743], // dcaron
  ["ľ", 400], // lcaron
  ["ť", 389], // tcaron
  ["Œ", 1000], // OE
  ["œ", 944], // oe
  ["–", 556], // endash
  ["—", 1000], // emdash
  ["‘", 278], // quoteleft
  ["’", 278], // quoteright
  ["“", 500], // quotedblleft
  ["”", 500], // quotedblright
  ["•", 350], // bullet
  ["…", 1000], // ellipsis
  ["€", 556], // Euro
]);

/** The width of a glyph the table lacks, in thousandths of the font size: one font size. */
const UNKNOWN_ADVANCE = 1000;

const segmenter = new Intl.Segmenter();

/** A mark that combines with the letter before it and adds no width of its own. */
const COMBINING_MARK = /^\p{M}$/u;

/**
 * The advance of one glyph: its base letter's when the glyph is a letter
 * with non-enclosing marks, else {@link UNKNOWN_ADVANCE} if any part of it is
 * outside the table or it has an enclosing mark or emoji presentation.
 *
 * @param glyph - One grapheme cluster.
 * @returns Its width in thousandths of the font size.
 */
function glyphAdvance(glyph: string): number {
  if (/[\uFE0F\p{Me}]/u.test(glyph)) return UNKNOWN_ADVANCE;
  const direct = ADVANCES.get(glyph.normalize("NFC"));
  if (direct !== undefined) return direct;
  let total = 0;
  let bases = 0;
  for (const character of glyph.normalize("NFD")) {
    const advance = ADVANCES.get(character);
    if (advance !== undefined) {
      total += advance;
      bases += 1;
    } else if (!COMBINING_MARK.test(character) || bases === 0) {
      return UNKNOWN_ADVANCE;
    }
  }
  return bases === 0 ? UNKNOWN_ADVANCE : total;
}

/**
 * A text's glyphs, as user-perceived characters.
 *
 * @param text - Any text.
 * @returns Its graphemes in order.
 */
export function graphemes(text: string): readonly string[] {
  return Array.from(segmenter.segment(text), (segment) => segment.segment);
}

/**
 * How wide a glyph is.
 *
 * @param glyph - One grapheme cluster.
 * @returns Its advance in thousandths of the font size.
 */
export function glyphUnits(glyph: string): number {
  return glyphAdvance(glyph);
}

/**
 * How wide a text is in Helvetica Bold, in thousandths of the font size.
 * Whole numbers, so comparing widths needs no rounding.
 *
 * @param text - One line of text.
 * @returns The sum of its glyphs' advances.
 */
export function advanceUnits(text: string): number {
  let total = 0;
  for (const glyph of graphemes(text)) total += glyphAdvance(glyph);
  return total;
}
