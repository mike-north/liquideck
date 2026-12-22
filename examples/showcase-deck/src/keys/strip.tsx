/**
 * What covers the timeline: the chosen session's words, or else the last
 * minute before a meeting, filling the strip as it runs out. A tap on the
 * countdown joins the meeting; a tap on the words puts them away.
 */
import { cutLine, stripLayer } from "@liquideck/core";
import { calendar, join, upNext } from "../sources/calendar.js";
import { answeredCountdown, chosenSession } from "../state/chosen.js";
import { Ask, chosen } from "./ask.js";

const COUNTDOWN_MS = 60_000;

export const overTimeline = stripLayer({
  read: (view) => {
    const session = chosen(view);
    if (session !== undefined) return { session, soon: undefined };
    const meeting = upNext(view.data(calendar).value?.meetings ?? [], view.now);
    if (meeting === undefined || meeting.id === view.state(answeredCountdown)) return undefined;
    const left = meeting.start.getTime() - view.now.getTime();
    return left > COUNTDOWN_MS ? undefined : { session, soon: { meeting, left } };
  },
  show: (it) => {
    if (it === undefined) return null;
    if (it.session !== undefined) return <Ask session={it.session} />;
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
    return it.session !== undefined ? chosenSession.close() : [join(it.soon.meeting), answeredCountdown.answer(it.soon.meeting.id)];
  },
});
