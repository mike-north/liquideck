/** Synthetic persistence evidence isolates revision ordering from file ownership. */
import type { ReactionHistory } from "../../src/index.js";
import { historyOf, snapshotOf } from "../../src/reaction-history.js";

/**
 * Model a receipt that identifies the loaded saved operation. Real reply-time
 * reports with held writes ahead of saved data cannot establish this evidence.
 */
export function olderEvidence(history: ReactionHistory): ReactionHistory {
  const snapshot = snapshotOf(history);
  return historyOf({ ...snapshot, kept: snapshot.kept.map(report => ({ ...report, held: report.saved })) });
}
