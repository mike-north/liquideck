/**
 * The meeting keys: four keys with a ring that empties toward the next
 * meeting, or through the one under way, and beside them its title, Join and
 * Running late. A meeting tapped on the timeline takes their place for a
 * while.
 */
import { key, Words, type View } from "@liquideck/core";
import { calendar, join, sayLate, underWay, upNext, type Meeting } from "../sources/calendar.js";
import { chosenMeeting, joinedFor } from "../state/chosen.js";
import { arc, CornerWords, fourKeys } from "./wide.js";

const MINUTE = 60_000;
const COLOR = "#7d7aff";
const RADIUS = 122;

/** The ring is full an hour before a meeting. */
const FULL_MS = 60 * MINUTE;

/** Join lights up this long before a meeting. */
const JOIN_MS = 5 * MINUTE;

const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** "10:40", with no room for the half of the day. */
const clock = (moment: Date): string => TIME.format(moment).replace(/\s[AP]M$/u, "");

/**
 * The meeting the keys are about: the one tapped, else the next once it is
 * time to join it, else the one under way, else the next.
 */
const readMeeting = (view: View) => {
  const { value, stale } = view.data(calendar);
  const all = value?.meetings ?? [];
  const next = upNext(all, view.now);
  const joinable = next !== undefined && next.start.getTime() - view.now.getTime() <= JOIN_MS ? next : undefined;
  const meeting = all.find(({ id }) => id === view.state(chosenMeeting).value) ?? joinable ?? underWay(all, view.now) ?? next;
  if (meeting === undefined) return { meeting, nothing: value === undefined ? "…" : "free", stale } as const;
  const toStart = meeting.start.getTime() - view.now.getTime();
  const toEnd = meeting.end.getTime() - view.now.getTime();
  const phase = toEnd <= 0 ? "over" : toStart <= 0 ? "on" : "ahead";
  return { meeting, stale, phase, toStart, toEnd } as const;
};

type Read = Extract<ReturnType<typeof readMeeting>, { readonly meeting: Meeting }>;

/** How much of the ring is left. */
const shareLeft = ({ phase, toStart, toEnd, meeting }: Read): number =>
  phase === "over" ? 0 : phase === "on" ? toEnd / (meeting.end.getTime() - meeting.start.getTime()) : Math.min(1, toStart / FULL_MS);

/** The number in the ring and its unit: minutes, or hours from 100 minutes up. */
const countdown = ({ phase, toStart, toEnd }: Read): readonly [string, string] => {
  if (phase === "over") return ["–", "over"];
  const minutes = Math.ceil((phase === "on" ? toEnd : toStart) / MINUTE);
  return minutes < 100 ? [String(minutes), "min"] : [String(Math.round(minutes / 6) / 10), "hours"];
};

export const meetingRing = fourKeys({
  read: readMeeting,
  picture: (it) => (
    <g>
      <path d={arc(RADIUS, 1)} stroke={COLOR} strokeWidth={12} opacity={0.25} fill="none" />
      {it.meeting && shareLeft(it) > 0 && <path d={arc(RADIUS, shareLeft(it))} stroke={COLOR} strokeWidth={12} strokeLinecap="round" fill="none" />}
    </g>
  ),
  corner: (it, corner) => {
    if (it.meeting === undefined) return corner === "topLeft" ? <CornerWords corner={corner} text={it.nothing} /> : corner === "bottomRight" && it.stale ? <CornerWords corner={corner} text="stale" /> : null;
    const { meeting, phase, stale } = it;
    const [number, unit] = countdown(it);
    const words = {
      topLeft: number,
      topRight: unit,
      bottomLeft: { ahead: "until", on: "left", over: "" }[phase],
      bottomRight: stale ? "stale" : { ahead: clock(meeting.start), on: "", over: "" }[phase],
    };
    return <CornerWords corner={corner} text={words[corner]} fontSize={corner === "topLeft" ? 62 : 24} />;
  },
});

export const meetingTitle = key({
  read: readMeeting,
  show: (it) => (it.meeting === undefined ? null : <Words text={it.meeting.title} label={TIME.format(it.meeting.start)} />),
});

export const joinKey = key({
  read: readMeeting,
  show: (it) => {
    if (it.meeting === undefined || it.phase === "over") return null;
    const open = it.phase === "on" || it.toStart <= JOIN_MS;
    return <Words text="Join" color={open ? "#30d158" : "#8e8e93"} glow={open ? 0.5 : 0} />;
  },
  tap: (it) => (it.meeting === undefined || it.phase === "over" ? undefined : it.phase === "ahead" ? [join(it.meeting), joinedFor.start(it.meeting.start)] : join(it.meeting)),
});

export const lateKey = key({
  read: readMeeting,
  show: (it) => {
    if (it.meeting === undefined || it.phase === "over") return null;
    return it.meeting.saidLate ? <Words text="They know" color="#30d158" /> : <Words text="Running late" />;
  },
  tap: (it) => (it.meeting === undefined || it.phase === "over" || it.meeting.saidLate ? undefined : sayLate(it.meeting.id)),
});
