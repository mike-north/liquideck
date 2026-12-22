/**
 * The attention keys: four keys that pulse as one while a session needs the
 * user, in the colour of the most pressing reason. A tap puts that session's
 * question on the strip; the next tap moves on to the next session.
 *
 * In a meeting the four stay lit but hold still.
 */
import { Breathe, type View } from "@liquideck/core";
import { agents, needingYou } from "../sources/agents.js";
import { calendar, underWay } from "../sources/calendar.js";
import { chosenSession } from "../state/chosen.js";
import { LOOKS } from "./looks.js";
import { arc, CENTRE, CornerWords, fourKeys, MIDDLE } from "./wide.js";

const RADIUS = 122;
const PULSE_MS = 1_800;

/** Whether a meeting is under way: the deck stops moving for it. */
export const inMeeting = (view: View): boolean => underWay(view.data(calendar).value?.meetings ?? [], view.now) !== undefined;

export const attention = fourKeys({
  read: (view) => {
    const { value, stale } = view.data(agents);
    const waiting = needingYou(value?.sessions ?? []);
    return { known: value !== undefined, stale, waiting, chosen: view.state(chosenSession).value, still: inMeeting(view) };
  },
  picture: ({ waiting: [first], still }) => {
    const color = first === undefined ? LOOKS.done.color : LOOKS[first.status].color;
    const ring = (
      <g>
        <defs>
          <radialGradient id="orb">
            <stop offset={0.55} stopColor={color} stopOpacity={0} />
            <stop offset={1} stopColor={color} stopOpacity={0.55} />
          </radialGradient>
        </defs>
        <circle cx={MIDDLE} cy={MIDDLE} r={RADIUS} fill="url(#orb)" />
        <path d={arc(RADIUS, 1)} stroke={color} strokeWidth={12} fill="none" />
      </g>
    );
    if (first === undefined) return <g opacity={0.35}>{ring}</g>;
    return still ? ring : <Breathe period={PULSE_MS}>{ring}</Breathe>;
  },
  corner: ({ known, stale, waiting }, corner) => {
    const [first] = waiting;
    if (corner === "topLeft") return <CornerWords corner={corner} text={known ? String(waiting.length) : "…"} fontSize={72} />;
    if (corner === "topRight") return <CornerWords corner={corner} text={waiting.length === 1 ? "needs" : "need"} />;
    if (corner === "bottomRight") return <CornerWords corner={corner} text={stale ? "stale" : "you"} />;
    const { x, y } = CENTRE.bottomLeft;
    return first === undefined ? null : <g transform={`translate(${String(x)} ${String(y)})`}>{LOOKS[first.status].mark(LOOKS[first.status].color)}</g>;
  },
  tap: ({ waiting, chosen }) => {
    const next = waiting[waiting.findIndex(({ name }) => name === chosen) + 1];
    return next === undefined ? chosenSession.close() : chosenSession.choose(next.name);
  },
});
