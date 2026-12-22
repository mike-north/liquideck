/**
 * The coding agents: each Claude Code session, why it stopped, and the
 * actions that answer it.
 *
 * Both ends are stand-ins over made-up sessions kept here. A real source
 * would read the latest record a hook wrote for each session, and `answer`
 * would hand the choice to the `PermissionRequest` hook waiting for it.
 */
import { action, defineActions, defineSource, oneOf, type SourceData } from "@liquideck/core";
import { classify, type Status } from "./hook-records.js";
import { latest, reply, sentBy, type Answer, type Sent } from "./sample-sessions.js";

const started = new Date();
let replies: readonly Sent[] = [];

/** Every record sent so far: the sample story, then what answers led to. */
const sentSoFar = (now: Date): readonly Sent[] => [...sentBy(now, started), ...replies.filter(({ at }) => at <= now)].sort((a, b) => a.at.getTime() - b.at.getTime());

/** Every session, fetched each second: a person is waiting on the answer. */
export const agents = defineSource({
  name: "agents",
  cadenceMs: 1_000,
  shape: {
    sessions: [
      {
        name: "string",
        status: oneOf("working", "permission", "question", "failed", "done"),
        since: "date",
        says: "string",
        ask: "string",
        options: [{ label: "string" }],
      },
    ],
  },
  fetch: () => Promise.resolve({ sessions: latest(sentSoFar(new Date())).map(({ session, ask, at, record }) => ({ name: session, ask, since: at, ...classify(record) })) }),
});

/** One session, as the deck reads it. */
export type Session = SourceData<typeof agents>["sessions"][number];

/** What needs the user, the most pressing first. A finished session can wait. */
const PRESSING: readonly Status[] = ["permission", "question", "failed"];

/** The sessions that need the user, the most pressing first, then the longest waiting. */
export const needingYou = (sessions: readonly Session[]): readonly Session[] =>
  sessions.filter(({ status }) => PRESSING.includes(status)).sort((a, b) => PRESSING.indexOf(a.status) - PRESSING.indexOf(b.status) || a.since.getTime() - b.since.getTime());

/** The sessions once an answer has worked: the request it was for is gone, and any other stands. */
export const answered = (sessions: readonly Session[], { session, ask }: Answer): readonly Session[] =>
  sessions.map((each) => (each.name === session && each.ask === ask ? { ...each, status: "working", options: [] } : each));

export const { answer, openSession } = defineActions({
  /** Answer what a session asked. It is expected to carry on at once. */
  answer: action(
    (given: Answer, { now }) => {
      replies = [...replies, ...reply(sentSoFar(now), given, now)];
      console.log(`agents: ${given.session} was told ${given.choice}`);
    },
    {
      expect: (given) => agents.patch(({ sessions }) => ({ sessions: answered(sessions, given) })),
    },
  ),
  /** Bring a session's window to the front. */
  openSession: action((session: string) => {
    console.log(`agents: open ${session}`);
  }),
});
