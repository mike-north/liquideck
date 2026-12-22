/** Text broken into lines for a picture that draws its own. */
import { cutLine } from "@liquideck/core";

/** Where the lines go: their width, their font size and how many there may be. */
export interface LineBox {
  readonly width: number;
  readonly fontSize: number;
  readonly maxLines: number;
}

/**
 * Text broken at its spaces, the last line cut with "…" when there is more
 * than fits, and whether the lines are the text exactly: a line break or a
 * run of spaces that the lines do not show makes them less than whole.
 */
export function linesOf(text: string, box: LineBox): { readonly lines: readonly string[]; readonly whole: boolean } {
  const cut = (line: string) => cutLine(line, box);
  const lines: string[] = [];
  for (const word of text.trim().split(/\s+/)) {
    const longer = [lines.at(-1), word].filter((each) => each !== undefined).join(" ");
    if (lines.length > 0 && cut(longer) === longer) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  // What is left past the last line joins it, so the cut shows there is more.
  const shown = lines.length <= box.maxLines ? lines : [...lines.slice(0, box.maxLines - 1), lines.slice(box.maxLines - 1).join(" ")];
  const drawn = shown.map(cut);
  return { lines: drawn, whole: drawn.join(" ") === text };
}
