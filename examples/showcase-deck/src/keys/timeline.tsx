/**
 * The day across the strip: each dial's slice is one hour. Meetings are
 * blocks and the white line is now.
 *
 * Turning any dial scrolls by hours, pressing one goes back to now, and
 * tapping an hour picks its meeting.
 */
import { dial, type DialNumber, type View } from "@liquideck/core";
import { calendar, type Meeting } from "../sources/calendar.js";
import { chosenMeeting, scrolled } from "../state/chosen.js";
import { linesOf } from "./lines.js";

const HOUR = 3_600_000;
const SLICE = 200;
const BLOCK = { top: 26, height: 68, gap: 3 };

/** Now is in the second slice, so an hour of the past stays in sight. */
const HOURS_BEFORE = 1;

const HOUR_LABEL = new Intl.DateTimeFormat("en-US", { hour: "numeric" });

/** The start of the hour a slice shows. */
const hourOf = (slice: DialNumber, now: Date, scrolledBy: number): Date => {
  const hour = new Date(now);
  hour.setMinutes(0, 0, 0);
  return new Date(hour.getTime() + (slice - 1 - HOURS_BEFORE + scrolledBy) * HOUR);
};

const overlap = (a: Meeting, b: Meeting): boolean => a.start < b.end && b.start < a.end;

/** Which of a clash's rows a meeting is drawn in, and of how many: two at once each take half the height. */
const rowOf = (meeting: Meeting, all: readonly Meeting[]): { readonly row: number; readonly rows: number } => {
  const clash = all.filter((each) => overlap(each, meeting));
  return { row: clash.findIndex(({ id }) => id === meeting.id), rows: clash.length };
};

const readHour = (slice: DialNumber) => (view: View) => {
  const { value, stale } = view.data(calendar);
  const start = hourOf(slice, view.now, view.state(scrolled).hours);
  const end = new Date(start.getTime() + HOUR);
  const all = value?.meetings ?? [];
  /** Where a moment falls on this slice, in whole pixels, so the slice is redrawn only when something moves. */
  const x = (moment: Date): number => Math.round(((moment.getTime() - start.getTime()) / HOUR) * SLICE);
  return {
    label: HOUR_LABEL.format(start),
    stale,
    now: x(view.now),
    meetings: all
      .filter((each) => each.start < end && start < each.end)
      .map((meeting) => ({ ...rowOf(meeting, all), id: meeting.id, title: meeting.title, from: x(meeting.start), to: x(meeting.end), over: meeting.end <= view.now, chosen: view.state(chosenMeeting).value === meeting.id })),
  };
};

export const hourDial = (slice: DialNumber) =>
  dial({
    read: readHour(slice),
    show: ({ label, stale, now, meetings }) => (
      <g>
        <text x={8} y={17} fontSize={14} fontWeight="bold" fill="#8e8e93">
          {stale ? `${label} (stale)` : label}
        </text>
        <line x1={0} y1={0} x2={0} y2={100} stroke="#3a3a3c" strokeWidth={2} />
        {meetings.map(({ title, from, to, row, rows, over, chosen }) => {
          const height = BLOCK.height / rows;
          const top = BLOCK.top + row * height;
          const fontSize = rows > 2 ? 14 : 18;
          const { lines } = linesOf(title, { width: Math.max(to - from - 16, 0), fontSize, maxLines: rows === 1 ? 2 : 1 });
          const middle = top + (height - BLOCK.gap) / 2 + fontSize * 0.35;
          return (
            <g opacity={over ? 0.4 : 1}>
              <rect x={from + 1} y={top} width={to - from - 2} height={height - BLOCK.gap} rx={6} fill={chosen ? "#7d7aff" : "#403e9c"} />
              {lines.map((line, index) => (
                <text x={from + 9} y={middle + (index - (lines.length - 1) / 2) * 22} fontSize={fontSize} fontWeight="bold" fill="#ffffff">
                  {line}
                </text>
              ))}
            </g>
          );
        })}
        {now >= 0 && now < SLICE && <line x1={now} y1={0} x2={now} y2={100} stroke="#ffffff" strokeWidth={3} />}
      </g>
    ),
    turn: (ticks) => scrolled.by(ticks),
    press: scrolled.back(),
    tap: ({ meetings }) => {
      const [first] = meetings;
      return first && chosenMeeting.choose(first.id);
    },
  });
