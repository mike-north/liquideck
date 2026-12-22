/**
 * What the user is looking at: a session, a meeting, and how far the
 * timeline is scrolled. Each goes back by itself, so the deck returns to
 * now when it is left alone. Losing any of them costs one tap.
 */
import { state, type Message } from "@liquideck/core";

const after = (now: Date, seconds: number) => new Date(now.getTime() + seconds * 1000);

const nothing = { value: undefined as string | undefined, until: undefined as Date | undefined };

/** The session whose question is on the strip, by name, for 30 s. */
export const chosenSession = state({
  initial: nothing,
  on: {
    choose: (_, { payload, now }: Message<string>) => ({ value: payload, until: after(now, 30) }),
    close: () => nothing,
  },
  expires: ({ until }) => until,
});

/** The meeting tapped on the timeline, by id, for 20 s. */
export const chosenMeeting = state({
  initial: nothing,
  on: { choose: (_, { payload, now }: Message<string>) => ({ value: payload, until: after(now, 20) }) },
  expires: ({ until }) => until,
});

/** How many hours the timeline is scrolled from now, for 20 s after the last turn. */
export const scrolled = state({
  initial: { hours: 0, until: undefined as Date | undefined },
  on: {
    by: (current, { payload, now }: Message<number>) => ({ hours: current.hours + payload, until: after(now, 20) }),
    back: () => ({ hours: 0, until: undefined }),
  },
  expires: ({ until }) => until,
});

/** The meeting whose countdown the user has answered, by id. */
export const answeredCountdown = state({ initial: "", on: { answer: (_, { payload }: Message<string>) => payload } });
