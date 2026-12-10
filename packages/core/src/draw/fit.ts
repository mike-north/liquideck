/**
 * Text that fits its box: wrapped at spaces onto at most a few lines, sized
 * to the largest font that fits, and truncated with `…` when even the
 * smallest size does not. The parts use it, so a deck never hand-writes a
 * word wrap or a character cut for a key.
 *
 * There is no font to measure against in a headless deck, nor in the
 * plugin, so widths come from a table: each glyph counts its advance width
 * in Helvetica Bold, and a glyph the table lacks counts one font size
 * (./glyph-widths.ts). A glyph is a user-perceived character, so an emoji or
 * a flag counts once.
 *
 * Wrapping keeps words together. Truncation may end within a word: both an
 * overlong word and the last kept line can lose glyphs to make room for `…`.
 * A cut can remove several words, so a key shows the text as written or a
 * leading portion ending in `…`.
 */
import { advanceUnits, glyphUnits, graphemes } from "./glyph-widths.js";

/**
 * The distance between two lines' baselines, as a multiple of the font size.
 */
export const LINE_HEIGHT = 1.2;

/** The mark a truncated text ends with. */
const ELLIPSIS = "…";

/**
 * Where text must fit, and the sizes it may take.
 */
export interface TextBox {
  /** The widest a line may be, in pixels. */
  readonly width: number;
  /** The tallest the block of lines may be, in pixels. */
  readonly height: number;
  /** The most lines the text may take. */
  readonly maxLines: number;
  /** The largest font size, in pixels. */
  readonly maxSize: number;
  /** The smallest font size, in pixels; below it the text is truncated instead. */
  readonly minSize: number;
}

/**
 * Text fitted to a box: its lines, in order, and the font size they share.
 */
export interface FittedText {
  readonly lines: readonly string[];
  readonly fontSize: number;
}

/**
 * Available width in thousandths of a pixel, the units of glyph advance
 * times font size. Allow for roundoff in a calculated box width so sizing
 * and cutting both keep a line that exactly fills the box.
 */
function widthLimit(width: number): number {
  return width * 1000 + 1e-6;
}

/**
 * Whether a text of some advance fits a width at a font size.
 *
 * @param units - The text's advance, in thousandths of the font size.
 * @param fontSize - The font size, in pixels.
 * @param width - The line's width, in pixels.
 * @returns Whether the text is no wider than the line.
 */
function fits(units: number, fontSize: number, width: number): boolean {
  return units * fontSize <= widthLimit(width);
}

/**
 * How many lines of a font size fit in a height.
 *
 * @param height - The block's height, in pixels.
 * @param fontSize - The font size, in pixels.
 * @returns The number of lines, at least one.
 */
function linesInHeight(height: number, fontSize: number): number {
  return Math.max(1, Math.floor((height - fontSize) / (fontSize * LINE_HEIGHT)) + 1);
}

/**
 * The longest prefix of a text that, ending in `…`, fits a width at a font
 * size. Always ends in `…`, and is `…` alone when not even one glyph fits
 * beside it.
 *
 * @param text - One line of text.
 * @param width - The widest it may be, in pixels.
 * @param fontSize - The font size, in pixels.
 * @returns The prefix and `…`.
 */
function ellipsize(text: string, width: number, fontSize: number): string {
  let kept = "";
  let units = glyphUnits(ELLIPSIS);
  for (const glyph of graphemes(text)) {
    units += glyphUnits(glyph);
    if (!fits(units, fontSize, width)) break;
    kept += glyph;
  }
  return `${kept.trimEnd()}${ELLIPSIS}`;
}

/**
 * Cut a text to a width, ending it in `…` when it was cut.
 *
 * @param text - One line of text.
 * @param width - The widest it may be, in pixels.
 * @param fontSize - The font size, in pixels.
 * @returns The text as written when it fits, else its prefix and `…`.
 */
function truncate(text: string, width: number, fontSize: number): string {
  return fits(advanceUnits(text), fontSize, width) ? text : ellipsize(text, width, fontSize);
}

/**
 * The text without the whitespace after its last word. That whitespace
 * starts no line of its own: `"Foo\n"` is one line. The one rule
 * {@link fitText} and {@link breakLines} share, so a part sizing room for a
 * text's lines agrees with how the text is then drawn.
 *
 * @param text - The text.
 * @returns The text up to its last word.
 */
function withoutTrailingSpace(text: string): string {
  return text.trimEnd();
}

/**
 * How many lines the author's own line breaks (`\n`) give a text, counted
 * as {@link fitText} counts them, before any wrapping at spaces.
 *
 * @param text - The text.
 * @returns At least 1.
 */
export function breakLines(text: string): number {
  return withoutTrailingSpace(text).split("\n").length;
}

/**
 * Wrap text at spaces onto lines of at most a width. A newline in the text
 * always starts a new line.
 *
 * @param text - The text to wrap.
 * @param width - The widest a line may be, in pixels.
 * @param fontSize - The font size, in pixels.
 * @returns The lines, and whether some word alone was too wide for a line.
 */
function wrap(text: string, width: number, fontSize: number): { readonly lines: readonly string[]; readonly overlong: boolean } {
  const lines: string[] = [];
  let overlong = false;
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/u).filter((word) => word !== "");
    let line = "";
    for (const word of words) {
      if (!fits(advanceUnits(word), fontSize, width)) overlong = true;
      const candidate = line === "" ? word : `${line} ${word}`;
      if (line !== "" && !fits(advanceUnits(candidate), fontSize, width)) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return { lines, overlong };
}

/**
 * Fit text to a box: the largest font size from `maxSize` down to `minSize`
 * at which the text wraps at spaces onto at most `maxLines` lines that fit
 * the box's width and height. When none does, the text is drawn at
 * `minSize`, each overlong word cut with `…`, and cut after the last line
 * that fits, that line ending in `…`.
 *
 * @example
 * ```ts
 * fitText("Renew passport application", { width: 121, height: 90, maxLines: 3, maxSize: 30, minSize: 12 });
 * // { lines: ["Renew", "passport", "application"], fontSize: 18 }
 * ```
 *
 * @param text - The text, with `\n` for a line break the author wants.
 * @param box - Where it must fit.
 * @returns The lines and their font size.
 */
export function fitText(text: string, box: TextBox): FittedText {
  const trimmed = withoutTrailingSpace(text);
  for (let fontSize = Math.floor(box.maxSize); fontSize > box.minSize; fontSize -= 1) {
    const { lines, overlong } = wrap(trimmed, box.width, fontSize);
    if (!overlong && lines.length <= Math.min(box.maxLines, linesInHeight(box.height, fontSize))) return { lines, fontSize };
  }
  const fontSize = box.minSize;
  const allowed = Math.min(box.maxLines, linesInHeight(box.height, fontSize));
  const { lines } = wrap(trimmed, box.width, fontSize);
  const cut = lines.map((line) => truncate(line, box.width, fontSize));
  if (cut.length <= allowed) return { lines: cut, fontSize };
  const last = cut[allowed - 1] ?? "";
  return { lines: [...cut.slice(0, allowed - 1), endWithEllipsis(last, box.width, fontSize)], fontSize };
}

/**
 * Mark a line as followed by more text: `…` appended, the line cut first if
 * the two would not fit.
 *
 * @param line - The last line kept.
 * @param width - The widest a line may be, in pixels.
 * @param fontSize - The font size, in pixels.
 * @returns The line ending in `…`.
 */
function endWithEllipsis(line: string, width: number, fontSize: number): string {
  return line.endsWith(ELLIPSIS) ? line : ellipsize(line, width, fontSize);
}

/**
 * A line kept within a width: as written, less any trailing whitespace, when it fits;
 * otherwise cut between glyphs (grapheme clusters), mid-word if needed, and ended
 * in `…`, with any whitespace before the `…` dropped. It neither wraps nor shrinks.
 *
 * The measure uses Adobe's published advances for Helvetica Bold. Core gives
 * every `<text>` the family `Helvetica, Arial, sans-serif`, on keys and strip
 * slices alike; draw with `fontWeight="bold"` to match the measure.
 * Arial Bold, the family's fallback, has the same advances glyph for glyph.
 * Measured glyphs are printable ASCII, Latin-1 letters and symbols (including
 * non-breaking space), `Œ`, `œ`, and the punctuation `…`, `—`, `–`, `‘`, `’`,
 * `“`, `”`, `•`, `€`. Accented forms of those letters use their base letter's
 * advance, except `ď`, `ľ` and `ť`, which have their own advances.
 * Non-enclosing combining marks after a measured character add no width.
 * This includes spacing marks (`\p{Mc}`), such as the mark in `aः`: ten
 * `aः` measure the same as ten `a`. A spacing mark can take space when drawn,
 * so such text may be returned uncut and still overflow the given width.
 * Other glyphs count one font size wide: emoji, flags, CJK, arrows, and sequences
 * with emoji presentation or enclosing marks (such as keycaps) do so too.
 *
 * When not even one glyph fits beside `…`, the result is `…` alone; it is
 * one font size wide, so it overflows a width narrower than the font size.
 *
 * @example
 * ```tsx
 * import { cutLine } from "@liquideck/core";
 *
 * const title = "Polish copper lamps tonight";
 * const width = 200 - 2 * 12; // A strip slice is 200 px wide; leave 12 px at each side.
 * <text x={12} y={44} fontSize={16} fontWeight="bold" fill="#ffffff">
 *   {cutLine(title, { width, fontSize: 16 })}
 * </text>
 * ```
 *
 * @param text - One line. A `\n` does not break it: it is measured as one
 * font size and kept, so split lines first.
 * @param box - Width and font size in device pixels, both finite; width must
 * be at least 0 and fontSize above 0. Use the fontSize of the `<text>` drawing
 * the line: drawing at another size may overflow or cut short. Call
 * {@link deviceFacts} with `STREAM_DECK_PLUS_XL`: a key uses `keyImageSize`
 * (144 px), a dial's slice uses `strip.sliceWidth` (200 px), and a strip layer
 * uses `strip.sliceWidth * strip.slices` (1200 px). Subtract the drawing's
 * margins from the width of the key, dial slice or strip it draws on.
 * @returns The line without trailing whitespace if it fits, otherwise its longest
 * leading run of glyphs that fits with `…` after it, with whitespace before `…` dropped.
 * Empty text is returned as it is when the dimensions are valid.
 * @throws RangeError when width is negative or non-finite, or fontSize is
 * zero, negative or non-finite, including when text is empty.
 *
 * @public
 */
export function cutLine(text: string, box: { readonly width: number; readonly fontSize: number }): string {
  // Invalid authored geometry must not look like a genuine cut, even for an empty line.
  if (!Number.isFinite(box.width) || box.width < 0) {
    throw new RangeError(`cutLine needs a finite width of at least 0; got ${String(box.width)}.`);
  }
  if (!Number.isFinite(box.fontSize) || box.fontSize <= 0) {
    throw new RangeError(`cutLine needs a finite font size above 0; got ${String(box.fontSize)}.`);
  }
  return truncate(withoutTrailingSpace(text), box.width, box.fontSize);
}

/**
 * The largest font size, from `maxSize` down to `minSize`, at which one line of text fits a width.
 *
 * @param text - The line.
 * @param width - The widest it may be, in pixels.
 * @param maxSize - The largest font size, in pixels.
 * @param minSize - The smallest font size, in pixels.
 * @returns The font size; `minSize` when even that is too large.
 */
export function lineSize(text: string, width: number, maxSize: number, minSize: number): number {
  const units = advanceUnits(text);
  const widest = Math.floor(maxSize);
  const byWidth = units === 0 ? widest : Math.floor(widthLimit(width) / units);
  return Math.max(minSize, Math.min(widest, byWidth));
}
