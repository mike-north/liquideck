/**
 * The day across the strip: each dial's slice is one hour. Meetings are
 * blocks and the white line is now.
 *
 * Turning any dial scrolls by hours, pressing one goes back to now, and
 * tapping an hour picks its meeting, then the next one in it.
 */
import { dial, type DialNumber, type View } from "@liquideck/core";
import { calendar, type Meeting } from "../sources/calendar.js";
import { chosenMeeting, scrolled } from "../state/chosen.js";
import { linesOf } from "./lines.js";

const HOUR = 3_600_000;
const SLICE = 200;
/** A block narrower than this has no room for a title. */
const NARROWEST = 40;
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

/** A meeting and where it is drawn: its row, and how many rows it shares the height with. */
interface Placed {
  readonly meeting: Meeting;
  readonly row: number;
  readonly rows: number;
}

/**
 * Meetings that touch, one after another, share the height: each takes the
 * first row that is free when it starts, and all of them use as many rows as
 * the busiest moment needs.
 */
function placed(all: readonly Meeting[]): readonly Placed[] {
  const groups: { readonly meeting: Meeting; readonly row: number }[][] = [];
  /** When each row of the last group is free again. */
  let free: Date[] = [];
  for (const meeting of all.filter(({ start, end }) => start < end).sort((a, b) => a.start.getTime() - b.start.getTime())) {
    if (free.every((end) => end <= meeting.start)) {
      groups.push([]);
      free = [];
    }
    const open = free.findIndex((end) => end <= meeting.start);
    const row = open === -1 ? free.length : open;
    free[row] = meeting.end;
    groups.at(-1)?.push({ meeting, row });
  }
  return groups.flatMap((group) => group.map((each) => ({ ...each, rows: Math.max(...group.map(({ row }) => row)) + 1 })));
}

const readHour = (slice: DialNumber) => (view: View) => {
  const { value, stale } = view.data(calendar);
  const start = hourOf(slice, view.now, view.state(scrolled).hours);
  const end = new Date(start.getTime() + HOUR);
  /** Where a moment falls on this slice, in whole pixels, so the slice is redrawn only when something moves. */
  const x = (moment: Date): number => Math.round(((moment.getTime() - start.getTime()) / HOUR) * SLICE);
  return {
    label: HOUR_LABEL.format(start),
    stale,
    now: x(view.now),
    meetings: placed(value?.meetings ?? [])
      .filter(({ meeting }) => meeting.start < end && start < meeting.end)
      .map(({ meeting, row, rows }) => ({ row, rows, id: meeting.id, title: meeting.title, from: x(meeting.start), to: x(meeting.end), over: meeting.end <= view.now, chosen: view.state(chosenMeeting).value === meeting.id })),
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
          const fontSize = Math.min(18, Math.floor(height * 0.6));
          const width = Math.max(to - from - 2, 1);
          const { lines } = width < NARROWEST ? { lines: [] } : linesOf(title, { width: width - 14, fontSize, maxLines: rows === 1 ? 2 : 1 });
          const middle = top + (height - BLOCK.gap) / 2 + fontSize * 0.35;
          return (
            <g opacity={over ? 0.4 : 1}>
              <rect x={from + 1} y={top} width={width} height={height - BLOCK.gap} rx={6} fill={chosen ? "#7d7aff" : "#403e9c"} />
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
    // The hour's first meeting that is not over, then the others in turn.
    tap: ({ meetings }) => {
      const inTurn = [...meetings.filter(({ over }) => !over), ...meetings.filter(({ over }) => over)];
      const next = inTurn[(inTurn.findIndex(({ chosen }) => chosen) + 1) % inTurn.length];
      return next && chosenMeeting.choose(next.id);
    },
  });
