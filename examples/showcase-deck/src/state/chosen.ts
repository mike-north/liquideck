/**
 * What the user has chosen: a request, a meeting, how far the timeline is
 * scrolled, and the start they joined for. Each goes back by itself, so the deck returns to
 * now when it is left alone. Losing any of them costs one tap.
 */
import { state, type Message } from "@liquideck/core";

const after = (now: Date, seconds: number) => new Date(now.getTime() + seconds * 1000);

const nothing = { value: undefined as string | undefined, until: undefined as Date | undefined };

/**
 * The request on the strip, by its `ask`, for 30 s. It is the request and not
 * the session, so when the session asks something else the words and their
 * answers close, and nothing new appears under a finger.
 */
export const chosenAsk = state({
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

/** The start the user has joined for, until it comes. A meeting that moves counts down again. */
export const joinedFor = state({
  initial: undefined as Date | undefined,
  on: { start: (_, { payload }: Message<Date>) => payload },
  expires: (start) => start,
});
