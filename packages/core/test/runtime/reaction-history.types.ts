/** Compile-time author boundary: hosts carry history without interpreting it. */
import type { MountedDeck, ReactionHistory } from "../../src/index.js";

/** Author code cannot access runtime-owned observation or storage records. */
export function author(history: ReactionHistory): unknown {
  return {
    // @ts-expect-error Points are hidden inside the opaque transfer token.
    readings: String(history.readings),
    // @ts-expect-error Revision and lineage records belong to the runtime.
    kept: String(history.kept),
  };
}

/** Only retirement produces a token; neither payloads nor failure causes construct one. */
export function construction(history: ReactionHistory): unknown {
  // @ts-expect-error History cannot be constructed by an author or host.
  const forged: ReactionHistory = {};
  // @ts-expect-error No runtime records are exposed on the token.
  const payload: unknown = history.opaque;
  return { forged, payload };
}

/** A failure cause is meaningful only without a predecessor token. */
export function commitment(deck: MountedDeck, history: ReactionHistory): void {
  deck.handover.commit(history); deck.handover.commitWithoutHistory("failed");
  // @ts-expect-error A supplied token cannot be silently discarded by a cause.
  deck.handover.commit(history, "timeout");
  // @ts-expect-error Retired history is not an unavailable cause.
  deck.handover.commitWithoutHistory(history);
}
