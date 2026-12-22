/**
 * The world the deck's tests start in: a weekday morning at 10:40, five
 * sessions that each stopped for a different reason or not at all, and two
 * meetings, neither under way.
 */
import { serving, startDeck, type TestDeck } from "@liquideck/testing";
import deck from "../src/deck.js";
import { agents, type Session } from "../src/sources/agents.js";
import { calendar, type Meeting } from "../src/sources/calendar.js";

export const NOW = "2026-11-02T10:40";

/** A moment on the test's day. */
export const at = (time: string): Date => new Date(`2026-11-02T${time}`);

export const session = (name: string, status: Session["status"], says: string, more: Partial<Session> = {}): Session => ({ name, status, says, since: at("10:35"), ask: `${name}-1`, options: [], ...more });

export const meeting = (id: string, start: string, end: string, title = id): Meeting => ({ id, title, start: at(start), end: at(end), url: `https://meet.example.com/${id}`, saidLate: false });

export const SESSIONS: readonly Session[] = [
  session("docs", "done", "Every link resolves."),
  session("web", "working", "Move the settings page"),
  session("billing", "failed", "API Error: Rate limit reached"),
  session("mobile", "question", "Where should drafts live?", { options: [{ label: "SQLite" }, { label: "Files" }] }),
  session("infra", "permission", "pnpm db:migrate --env staging"),
];

export const MEETINGS: readonly Meeting[] = [meeting("review", "11:30", "12:15", "Design review"), meeting("demo", "14:00", "14:30", "Demo hour")];

/** Start the deck with these sessions and meetings, the default ones when left out. */
export const start = ({ sessions = SESSIONS, meetings = MEETINGS, now = NOW }: { readonly sessions?: readonly Session[]; readonly meetings?: readonly Meeting[]; readonly now?: string } = {}): Promise<TestDeck> =>
  startDeck(deck, { at: now, data: [serving(agents, { sessions }), serving(calendar, { meetings })] });
