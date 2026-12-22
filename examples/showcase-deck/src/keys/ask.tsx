/**
 * What the chosen session said, across the whole strip, and its answers on
 * the row beneath the sessions.
 *
 * The rule that joins them: only what the strip shows whole can be answered
 * from the deck. A command too long for two lines ends in "…", and its keys
 * offer Open alone, so nobody allows the part they could not read.
 */
import { container, key, Words, type Color, type Key, type View } from "@liquideck/core";
import { agents, answer, openSession, type Session } from "../sources/agents.js";
import { chosenSession } from "../state/chosen.js";
import { linesOf } from "./lines.js";
import { LOOKS } from "./looks.js";

const MARGIN = 24;
const BOX = { width: 1200 - 2 * MARGIN, fontSize: 27, maxLines: 2 };

/** The session chosen on the deck, while it lasts. */
export const chosen = (view: View): Session | undefined => {
  const { value: name } = view.state(chosenSession);
  return view.data(agents).value?.sessions.find((each) => each.name === name);
};

/** The chosen session's words, across the strip. */
export const Ask = ({ session }: { readonly session: Session }) => {
  const { color, word } = LOOKS[session.status];
  return (
    <g>
      <rect width={1200} height={100} fill="#000000" />
      <rect width={8} height={100} fill={color} />
      <text x={MARGIN} y={24} fontSize={17} fontWeight="bold" fill={color}>
        {`${session.name} · ${word}`}
      </text>
      {linesOf(session.says, BOX).lines.map((line, index) => (
        <text x={MARGIN} y={54 + index * 32} fontSize={BOX.fontSize} fontWeight="bold" fill="#ffffff">
          {line}
        </text>
      ))}
    </g>
  );
};

const answerKey = (session: Session, text: string, choice: string, color: Color): Key =>
  key({ show: () => <Words text={text} color={color} glow={0.35} />, tap: [answer({ session: session.name, ask: session.ask, choice }), chosenSession.close()] });

/** The answers a session takes from the deck. */
const answersTo = (session: Session): readonly Key[] => {
  if (!linesOf(session.says, BOX).whole) return [];
  // A character that does not draw as itself could hide what a command does.
  if (session.status === "permission") return !/^[ -~]+$/.test(session.says) ? [] : [answerKey(session, "Allow", "allow", "#30d158"), answerKey(session, "Deny", "deny", "#ff453a")];
  return session.options.map(({ label }) => answerKey(session, label, label, LOOKS.question.color));
};

export const answers = container({
  area: { rows: 1, columns: 6 },
  // Keyed by the request, so a new one never appears under a press meant for the last.
  shows: (view) => chosen(view)?.ask,
  content: () => (view) => {
    const session = chosen(view);
    if (session === undefined) return [];
    return [...answersTo(session), key({ show: () => <Words text="Open" />, tap: [openSession(session.name), chosenSession.close()] })];
  },
});
