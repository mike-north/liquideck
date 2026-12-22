/**
 * The day's meetings, and the actions on one. The meetings are made up and
 * laid out around the moment the deck starts, so one is always about to
 * begin. A real source would read them from the user's calendar.
 */
import { action, defineActions, defineSource, openUrl, type SourceData } from "@liquideck/core";

const MINUTE = 60_000;

/** The sample day: each meeting's start and end, in minutes from the next one's start. */
const DAY = [
  [-165, -105, "Roadmap sync"],
  [-60, -30, "Support handover"],
  [0, 30, "Design review"],
  [60, 120, "Hiring panel"],
  [90, 135, "Platform office hours"],
  [180, 210, "Demo hour"],
  [270, 330, "Quarterly planning"],
] as const;

/** The sample day around a moment: the next meeting starts on a five-minute mark, two to seven minutes away. */
const sampleDay = (now: Date) => {
  const next = Math.ceil((now.getTime() + 2 * MINUTE) / (5 * MINUTE)) * 5 * MINUTE;
  return DAY.map(([from, to, title], index) => ({
    id: `meeting-${String(index)}`,
    title,
    start: new Date(next + from * MINUTE),
    end: new Date(next + to * MINUTE),
    url: `https://meet.example.com/${String(index)}`,
    saidLate: false,
  }));
};

let meetings = sampleDay(new Date());

/** The day's meetings, fetched every 30 s. */
export const calendar = defineSource({
  name: "calendar",
  shape: { meetings: [{ id: "string", title: "string", start: "date", end: "date", url: "string", saidLate: "boolean" }] },
  fetch: () => Promise.resolve({ meetings }),
});

/** One meeting, as the deck reads it. */
export type Meeting = SourceData<typeof calendar>["meetings"][number];

/** The meeting under way at a moment; of two, the one that started last. */
export const underWay = (all: readonly Meeting[], now: Date): Meeting | undefined => all.filter(({ start, end }) => start <= now && now < end).sort((a, b) => b.start.getTime() - a.start.getTime())[0];

/** The next meeting to start after a moment. */
export const upNext = (all: readonly Meeting[], now: Date): Meeting | undefined => all.filter(({ start }) => start > now).sort((a, b) => a.start.getTime() - b.start.getTime())[0];

/** Open a meeting's call. */
export const join = (meeting: Meeting) => openUrl(meeting.url);

const markLate = (all: readonly Meeting[], id: string) => all.map((each) => (each.id === id ? { ...each, saidLate: true } : each));

export const { sayLate } = defineActions({
  /** Tell a meeting's guests the user is running late. */
  sayLate: action(
    (id: string) => {
      meetings = markLate(meetings, id) as typeof meetings;
      console.log(`calendar: said late to ${id}`);
    },
    { expect: (id) => calendar.patch((data) => ({ meetings: markLate(data.meetings, id) })) },
  ),
});
