/**
 * Declared app reports from the preserved whole-deck ask. These constrain
 * the assessor's shape translation; they are never served to a study deck
 * directly and never supply expected pictures or prediction truth. In
 * particular OmniFocus includes the complete task lists, not just counts.
 */

import { SCORING_ZONE } from "./truth.ts";

/** The seven app-data families are independent of an author's source/export names. */
export const WHOLE_DECK_FAMILIES = ["omnifocus", "claude", "calendar", "audio", "music", "govee", "settings"] as const;
export type WholeDeckFamily = typeof WHOLE_DECK_FAMILIES[number];

/** The same existing sealed zone interprets every declared local app timestamp, independent of the observer host. */
const DATA_CLOCK = new Intl.DateTimeFormat("en-CA", { timeZone: SCORING_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** Convert a declared local app time to the instant matching the unchanged sealed question clock. */
function local(day: string, time: string): Date {
  const reference = new Date(`${day}T${time}:00.000Z`);
  const fields = new Map(DATA_CLOCK.formatToParts(reference).map(({ type, value }) => [type, value]));
  const part = (name: Intl.DateTimeFormatPartTypes): number => {
    const value = fields.get(name);
    if (value === undefined) throw new Error("The fixed sealed clock lacks a required calendar field.");
    return Number(value);
  };
  const shown = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return new Date(reference.getTime() - (shown - reference.getTime()));
}
/** The task records retain the ask's identities, titles, list memberships and flags. */
const TASKS = [
  { list: "past due", id: "of-101", title: "Renew passport application", project: "Admin", due: local("2026-10-30", "17:00"), flagged: true },
  { list: "past due", id: "of-102", title: "Reply to Priya about the API review", project: "LiquiDeck", due: local("2026-11-01", "12:00"), flagged: false },
  { list: "past due", id: "of-103", title: "Expense October travel", project: "Admin", due: local("2026-10-31", "17:00"), flagged: false },
  { list: "due today", id: "of-201", title: "Write the migration plan for the session store and circulate it to the platform team", project: "Platform", due: local("2026-11-02", "17:00"), flagged: true },
  { list: "due today", id: "of-202", title: "Book flights to Lisbon", project: "", due: local("2026-11-02", "12:00"), flagged: false },
  { list: "due today", id: "of-203", title: "Review ofocus-sdk PR", project: "ofocus", due: local("2026-11-02", "15:00"), flagged: false },
  { list: "due today", id: "of-204", title: "Call the vet", project: "Home", due: local("2026-11-02", "18:00"), flagged: false },
  { list: "due today", id: "of-205", title: "Pay the gardener", project: "Home", due: local("2026-11-02", "23:59"), flagged: false },
  { list: "due soon", id: "of-301", title: "Draft the Q1 roadmap", project: "LiquiDeck", due: local("2026-11-03", "17:00"), flagged: false },
  { list: "due soon", id: "of-302", title: "Renew domain names", project: "Admin", due: local("2026-11-04", "09:00"), flagged: true },
];
/** Claude's Normal and Busy reports keep all hook-file records, including waiting ages. */
const SESSIONS = [
  { id: "s-1", name: "liquideck", event: "permission", message: "Claude needs your permission to use Bash", since: local("2026-11-02", "10:36") },
  { id: "s-2", name: "ofocus-sdk", event: "stop", message: "Should I also bump the minor version?", since: local("2026-11-02", "10:31") },
  { id: "s-3", name: "macts", event: "running", message: "Running the test suite", since: local("2026-11-02", "10:39") },
  { id: "s-4", name: "dotfiles", event: "stop", message: "Done. The chezmoi template renders on both machines.", since: local("2026-11-02", "10:12") },
];
/** Calendar records include declined/all-day events so the authored client/view owns filtering. */
const EVENTS = [
  { id: "ev-0", title: "Sam's birthday", start: local("2026-11-02", "00:00"), end: local("2026-11-02", "00:00"), calendar: "Personal", answer: "accepted", video: "", allDay: true },
  { id: "ev-1", title: "Standup", start: local("2026-11-02", "09:00"), end: local("2026-11-02", "09:15"), calendar: "Work", answer: "accepted", video: "https://zoom.us/j/111", allDay: false },
  { id: "ev-2", title: "1:1 with Sam", start: local("2026-11-02", "10:30"), end: local("2026-11-02", "11:00"), calendar: "Work", answer: "accepted", video: "https://meet.google.com/abc-defg-hij", allDay: false },
  { id: "ev-3", title: "Design review: deck layouts", start: local("2026-11-02", "11:30"), end: local("2026-11-02", "12:30"), calendar: "Work", answer: "accepted", video: "https://zoom.us/j/333", allDay: false },
  { id: "ev-4", title: "Lunch", start: local("2026-11-02", "12:30"), end: local("2026-11-02", "13:00"), calendar: "Personal", answer: "accepted", video: "", allDay: false },
  { id: "ev-5", title: "Brown bag (optional)", start: local("2026-11-02", "13:00"), end: local("2026-11-02", "13:30"), calendar: "Work", answer: "declined", video: "https://zoom.us/j/555", allDay: false },
  { id: "ev-6", title: "Interview debrief", start: local("2026-11-02", "14:00"), end: local("2026-11-02", "14:30"), calendar: "Work", answer: "tentative", video: "https://zoom.us/j/666", allDay: false },
  { id: "ev-7", title: "Focus block", start: local("2026-11-02", "15:00"), end: local("2026-11-02", "16:00"), calendar: "Work", answer: "accepted", video: "", allDay: false },
  { id: "ev-8", title: "Dentist", start: local("2026-11-02", "16:30"), end: local("2026-11-02", "17:00"), calendar: "Personal", answer: "accepted", video: "", allDay: false },
];
/** Shared reports describe observed app state; no action is run to make a fixture true. */
const AUDIO = { volume: 45, muted: false, output: "Studio Display Speakers", connected: ["MacBook Pro Speakers", "Studio Display Speakers", "AirPods Pro", "Living Room HomePod"], micMuted: true };
const MUSIC = { state: "playing", title: "Teardrop", artist: "Massive Attack", album: "Mezzanine", position: 95, duration: 330, loved: false };
const LIGHTS = [
  { id: "desk", online: true, on: true, brightness: 80, temperature: 5000 },
  { id: "keyL", online: true, on: true, brightness: 60, temperature: 5600 },
  { id: "keyR", online: true, on: true, brightness: 60, temperature: 5600 },
  { id: "floor", online: true, on: false, brightness: 40, color: "#ff8c3c" },
  { id: "shelf", online: true, on: true, brightness: 30, color: "#5e5ce6" },
  { id: "bedroom", online: false, on: false, brightness: 10, temperature: 2200 },
];

/** Only report variants actually delivered by the fixed reading sequences are admitted. */
export function wholeDeckDeclaredReports(): Readonly<Record<WholeDeckFamily, Readonly<Record<string, unknown>>>> {
  return structuredClone({
    omnifocus: {
      Normal: { pastDue: 3, dueToday: 5, dueSoon: 2, tasks: TASKS },
      Recovers: { pastDue: 2, dueToday: 5, dueSoon: 2, tasks: TASKS.filter((task) => task.id !== "of-101") },
    },
    claude: {
      Normal: { sessions: SESSIONS },
      Busy: { sessions: [...SESSIONS, { id: "s-5", name: "platform-api", event: "permission", message: "Claude needs your permission to use Edit", since: local("2026-11-02", "10:20") }, { id: "s-6", name: "scratch", event: "stop", message: "Which branch should I use?", since: local("2026-11-02", "10:05") }] },
    },
    calendar: { Normal: { events: EVENTS }, "Empty day": { events: [] } },
    audio: { Normal: AUDIO, Live: { ...AUDIO, micMuted: false }, "No AirPods": { ...AUDIO, connected: AUDIO.connected.filter((name) => name !== "AirPods Pro") }, "On AirPods": { ...AUDIO, output: "AirPods Pro", volume: 30 } },
    music: { Normal: MUSIC, "Long title": { state: "playing", title: "Pyramid Song (Live at the Ether Festival, Royal Festival Hall)", artist: "Radiohead", position: 12, duration: 301, loved: true } },
    govee: {
      Normal: { lights: LIGHTS },
      "Focus on": { lights: LIGHTS.map((light) => light.id === "desk" ? { ...light, brightness: 100, temperature: 5000 } : light.id === "keyL" || light.id === "keyR" ? { ...light, brightness: 70, temperature: 5600 } : light.id === "floor" || light.id === "shelf" ? { ...light, on: false } : light) },
      "Key lights apart": { lights: LIGHTS.map((light) => light.id === "keyL" ? { ...light, brightness: 55 } : light.id === "keyR" ? { ...light, brightness: 65 } : light) },
    },
    settings: { Normal: { dnd: false, dark: true } },
  });
}
