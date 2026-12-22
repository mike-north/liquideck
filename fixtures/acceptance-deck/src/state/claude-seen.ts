/**
 * "Seen it": the sessions Mike held, with the state he saw each in. A key
 * stops breathing while its session is still in that state. Deck-owned,
 * because a session moves between the four keys as the order changes.
 */
import { state, type Message } from "@liquideck/core";
import type { ClaudeState } from "../sources/claude.js";

export const claudeSeen = state({
  // The cast types the state itself (its `S`), which the lint rule does not see.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  initial: {} as Readonly<Record<string, ClaudeState>>,
  on: {
    see: (seen, { payload: { id, state: saw } }: Message<{ readonly id: string; readonly state: ClaudeState }>) => ({ ...seen, [id]: saw }),
  },
});
