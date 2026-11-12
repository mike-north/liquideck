/**
 * The meeting app, as the curator writes it: whether the user is in a
 * call, and the actions that leave and rejoin it. It knows nothing of the
 * deck: no key, no UI state and no message of the deck is imported here,
 * so a key that must end its own mode after leaving says so itself, with
 * a follow-on on the action's `Do`.
 */
import { action, defineActions, defineSource } from "@liquideck/core";

/** Whether the user is in a call. */
export const calls = defineSource({ name: "calls", shape: { inCall: "boolean" }, fetch: () => Promise.resolve({ inCall: true }) });

/** Leaving and rejoining are one exclusive group: a run of either aborts the open run of the other. */
export const { leave, rejoin } = defineActions(
  { exclusive: true },
  {
    /** Leaves the call; the data shows the user out of it until the app reports. */
    leave: action(() => undefined, { expect: () => calls.patch(() => ({ inCall: false })) }),
    /** Rejoins the call; the data shows the user in it until the app reports. */
    rejoin: action(() => undefined, { expect: () => calls.patch(() => ({ inCall: true })) }),
  },
);

/** Plays a chime; it expects no change of data. */
export const { chime } = defineActions({ chime: action(() => undefined) });
