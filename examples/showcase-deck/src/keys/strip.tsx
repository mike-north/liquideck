/**
 * What covers the timeline: the chosen session's words, or else the last
 * minute before a meeting, filling the strip as it runs out. A tap on the
 * countdown joins the meeting; a tap on the words puts them away.
 */
import { cutLine, state, stripLayer, type Message } from "@liquideck/core";
import { calendar, join, upNext } from "../sources/calendar.js";
import { chosenAsk } from "../state/chosen.js";
import { Ask, chosen } from "./ask.js";

const COUNTDOWN_MS = 60_000;

/** The start the user has joined for, until it comes. A meeting that moves counts down again. */
const joinedFor = state({
  initial: undefined as Date | undefined,
  on: { start: (_, { payload }: Message<Date>) => payload },
  expires: (start) => start,
});

export const overTimeline = stripLayer({
  read: (view) => {
    const words = chosen(view);
    if (words !== undefined) return { words, soon: undefined };
    const meeting = upNext(view.data(calendar).value?.meetings ?? [], view.now);
    if (meeting === undefined || meeting.start.getTime() === view.state(joinedFor)?.getTime()) return undefined;
    const left = meeting.start.getTime() - view.now.getTime();
    return left > COUNTDOWN_MS ? undefined : { words, soon: { meeting, left } };
  },
  show: (it) => {
    if (it === undefined) return null;
    if (it.words !== undefined) return <Ask {...it.words} />;
    const { meeting, left } = it.soon;
    return (
      <g>
        <rect width={1200} height={100} fill="#1d1c4d" />
        <rect width={Math.round((1 - left / COUNTDOWN_MS) * 1200)} height={100} fill="#5e5ce6" />
        <text x={24} y={62} fontSize={36} fontWeight="bold" fill="#ffffff">
          {cutLine(`${meeting.title} in ${String(Math.ceil(left / 1000))} s`, { width: 820, fontSize: 36 })}
        </text>
        <text x={1176} y={60} fontSize={26} fontWeight="bold" textAnchor="end" fill="#ffffff">
          Tap to join
        </text>
      </g>
    );
  },
  tap: (it) => {
    if (it === undefined) return undefined;
    return it.words !== undefined ? chosenAsk.close() : [join(it.soon.meeting), joinedFor.start(it.soon.meeting.start)];
  },
});
