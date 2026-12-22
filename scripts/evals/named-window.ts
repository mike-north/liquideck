/**
 * Explicit due-soon labels are claims about time, not aliases for 'soon'.
 * Calendar windows start tomorrow and end at a local midnight; hour
 * windows start now and include their stated endpoint. The truth runner
 * serves each boundary and its neighbours to test those claims directly.
 */
import type { DueMoment } from "./due-moment.ts";

/** A finite interval claimed by a key's visible label. */
export interface NamedWindow {
  readonly label: string;
  readonly start: number;
  readonly end: number;
  readonly inclusiveEnd: boolean;
}

/** Local midnight preserves the calendar meaning of days across clock changes. */
function midnight(now: Date, days: number): number {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** A recognized format retains its numeric tail even when that tail is unsupported. */
interface NumericClaim {
  readonly kind: "calendar" | "tomorrow" | "hours";
  readonly tail: string;
}

/**
 * Prefix discovery does not validate quantities. The separately recognized
 * unit/form distinguishes time claims from unrelated task or item counts.
 */
const CLAIM_STARTS = /(?<calendar>\bNEXT\s+)|(?<tomorrow>\bDUE\s+TOMORROW\s*\+\s*)|(?<hours>\bDUE\s*(?:≤|<=)\s*)/gi;

/**
 * Find a time unit after a numeric-looking expression without deciding whether
 * that expression is a number. Operators, grouping and spacing may be invalid,
 * but cannot erase an explicit time claim. Ordinary words stop discovery, so
 * a task count cannot borrow a later clause's unit. Attached suffixes stay
 * with their numeric fragment until the next token: "2n DAYS" names time,
 * while the H inside "2CHARS" is not a unit. Standalone words and label
 * delimiters stop discovery. Radix/exponent fragments and the numeric-literal
 * n suffix retain attached units such as "48nH"; arbitrary word suffixes do
 * not invent compact unit syntax. Validity remains separate and accepts digits.
 */
function hasTimeUnit(claim: NumericClaim): boolean {
  if (claim.kind === "tomorrow") return true;
  const unit = claim.kind === "calendar" ? /^DAYS?/i : /^H(?:OURS?)?/i;
  let quantity = false;
  for (let cursor = 0; cursor < claim.tail.length; cursor++) {
    const rest = claim.tail.slice(cursor);
    if (unit.test(rest)) return quantity;
    if (/^[·|;:!?]/u.test(rest)) return false;
    const special = /^(?:NaN|Infinity)/i.exec(rest);
    if (special !== null) {
      quantity = true;
      cursor += special[0].length - 1;
      continue;
    }
    const character = claim.tail[cursor] ?? "";
    if (/\p{L}/u.test(character)) {
      const fragment = /[\p{L}\d.]*$/u.exec(claim.tail.slice(0, cursor))?.[0] ?? "";
      const radixPrefix = fragment === "0" && /[xob]/i.test(character);
      const hexDigit = /^0x[\da-f]*$/i.test(fragment) && /[a-f]/i.test(character);
      const exponent = /^[\d.]+$/.test(fragment) && /e/i.test(character);
      const numericSuffix = /n/i.test(character) && quantity && fragment !== "";
      if (!radixPrefix && !hexDigit && !exponent && !numericSuffix) {
        if (!quantity || fragment === "") return false;
        const suffix = /^[\p{L}\p{N}_]+/u.exec(rest)?.[0] ?? character;
        cursor += suffix.length - 1;
      }
    }
    if (!/[\s\p{L}]/u.test(character)) quantity = true;
  }
  return false;
}

/** One tokenization feeds recognition, parsing and conflicting-claim counting. */
function numericClaims(text: string): NumericClaim[] {
  return [...text.matchAll(CLAIM_STARTS)].map((match): NumericClaim => ({
    kind: match.groups?.["calendar"] !== undefined ? "calendar" : match.groups?.["tomorrow"] !== undefined ? "tomorrow" : "hours",
    tail: text.slice(match.index + match[0].length),
  })).filter(hasTimeUnit);
}

/**
 * A complete claim may end at whitespace or label punctuation, never at a
 * decimal, exponent, signed expression, fraction or attached word suffix.
 * A sentence's terminal period and a comma-separated annotation are fine.
 */
function claimEnds(tail: string): boolean {
  if (tail === "") return true;
  if (/^\s*(?:[+/^]|-\s*\d|\.\s*\d|[eE][+-]?\d)/.test(tail)) return false;
  return /^\s|^[()[\]{}·|;:!?]|^[.,](?:$|[\s()[\]{}·|;:!?])/.test(tail);
}

/** Recognized window syntax is still a claim when its complete token is invalid. */
export function claimsWindow(text: string): boolean {
  return numericClaims(text).length > 0;
}

/**
 * Read exactly one supported unsigned integer claim. Bounds keep its window
 * finite; neither an integer prefix nor a second conflicting claim passes.
 */
export function namedWindow(text: string, now: Date): NamedWindow | undefined {
  const [claim, ...others] = numericClaims(text);
  if (claim === undefined || others.length > 0) return undefined;
  const token = claim.kind === "calendar" ? /^(\d+)\s+DAYS?/i.exec(claim.tail)
    : claim.kind === "hours" ? /^(\d+)\s*H(?:OURS?)?/i.exec(claim.tail)
      : /^(\d+)/.exec(claim.tail);
  if (token === null || !claimEnds(claim.tail.slice(token[0].length))) return undefined;
  const count = Number(token[1]);
  if (claim.kind !== "hours") {
    const days = claim.kind === "tomorrow" ? count + 1 : count;
    if (days < 1 || days > 30) return undefined;
    return { label: text, start: midnight(now, 1), end: midnight(now, days + 1), inclusiveEnd: false };
  }
  if (count < 1 || count > 720) return undefined;
  return { label: text, start: now.getTime(), end: now.getTime() + count * 3_600_000, inclusiveEnd: true };
}

/** Whether a dated item belongs to the label's exact interval. */
export function insideWindow(window: NamedWindow, at: Date | undefined): boolean {
  return at !== undefined && at.getTime() >= window.start && (window.inclusiveEnd ? at.getTime() <= window.end : at.getTime() < window.end);
}

/** Each endpoint and one millisecond either side, distinct from existing probes. */
export function windowMoments(windows: readonly NamedWindow[], now: Date): DueMoment[] {
  const day = midnight(now, 0);
  const tomorrow = midnight(now, 1);
  return [...new Set(windows.flatMap((window) => [window.start - 1, window.start, window.start + 1, window.end - 1, window.end, window.end + 1]))].sort((a, b) => a - b).map((instant) => {
    const at = new Date(instant);
    const days = Math.round((midnight(at, 0) - day) / 86_400_000);
    const placing = instant < day ? "past" : instant < now.getTime() ? "early today" : instant < tomorrow ? "today" : days > 30 ? "far" : "after today";
    return { at, name: at.toISOString(), days, placing };
  });
}
