/**
 * What the chosen session said, across the whole strip, and its answers on
 * the row beneath the sessions.
 *
 * The rule that joins them: only what the deck shows whole and up to date can
 * be answered from it. When a command or a choice would be cut, or the
 * sessions have stopped reporting, the keys offer Open alone, so nobody
 * allows what they could not read.
 */
import { container, key, Words, type Color, type Key, type View } from "@liquideck/core";
import { agents, answer, openSession, type Session } from "../sources/agents.js";
import { chosenAsk } from "../state/chosen.js";
import { linesOf } from "./lines.js";
import { LOOKS } from "./looks.js";

const MARGIN = 24;
const STRIP = { width: 1200 - 2 * MARGIN, fontSize: 27, maxLines: 2 };

/** What `Words` fits on a key at its smallest: more than this, it cuts. */
const KEY = { width: 120, fontSize: 12, maxLines: 3 };

/** The keys the answers take, Open among them. */
const KEYS = 6;

/** The chosen session, while its request lasts, and whether the sessions stopped reporting. */
export const chosen = (view: View): { readonly session: Session; readonly stale: boolean } | undefined => {
  const { value: ask } = view.state(chosenAsk);
  const { value, stale } = view.data(agents);
  const session = value?.sessions.find((each) => each.ask === ask);
  return session && { session, stale };
};

/** The chosen session's words, across the strip. */
export const Ask = ({ session, stale }: { readonly session: Session; readonly stale: boolean }) => {
  const { color, word } = LOOKS[session.status];
  return (
    <g>
      <rect width={1200} height={100} fill="#000000" />
      <rect width={8} height={100} fill={color} />
      <text x={MARGIN} y={24} fontSize={17} fontWeight="bold" fill={color}>
        {`${session.name} · ${stale ? "stale" : word}`}
      </text>
      {linesOf(session.says, STRIP).lines.map((line, index) => (
        <text x={MARGIN} y={54 + index * 32} fontSize={STRIP.fontSize} fontWeight="bold" fill="#ffffff">
          {line}
        </text>
      ))}
    </g>
  );
};

const answerKey = (session: Session, text: string, choice: string, color: Color): Key =>
  key({ show: () => <Words text={text} color={color} glow={0.35} />, tap: [answer({ session: session.name, ask: session.ask, choice }), chosenAsk.close()] });

/** Whether text draws as itself: no character that is invisible, or that hides or reorders the rest. */
const drawsAsItself = (text: string): boolean => !/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u.test(text);

/** The answers a session takes from the deck. */
const answersTo = (session: Session): readonly Key[] => {
  if (!linesOf(session.says, STRIP).whole) return [];
  if (session.status === "permission") {
    // Beyond plain ASCII, two characters can look alike, and in a command that matters.
    return /^[ -~]+$/.test(session.says) ? [answerKey(session, "Allow", "allow", "#30d158"), answerKey(session, "Deny", "deny", "#ff453a")] : [];
  }
  const readable = [session.says, ...session.options.map(({ label }) => label)].every(drawsAsItself) && session.options.every(({ label }) => linesOf(label, KEY).whole);
  return readable && session.options.length < KEYS ? session.options.map(({ label }) => answerKey(session, label, label, LOOKS.question.color)) : [];
};

export const answers = container({
  area: { rows: 1, columns: KEYS },
  shows: (view) => chosen(view)?.session.ask,
  content: () => (view) => {
    const it = chosen(view);
    if (it === undefined) return [];
    const { session, stale } = it;
    // Open comes first, so it stays where it is when the answers come and go.
    return [key({ show: () => <Words text="Open" />, tap: [openSession(session.name), chosenAsk.close()] }), ...(stale ? [] : answersTo(session))];
  },
});
