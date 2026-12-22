/**
 * The arm of an eval: the programming model the user's agent builds with,
 * recorded on every run and every results file so that only runs on one
 * model are compared.
 *
 * There is one arm to run, {@link ARM}: decks written in JSX on LiquiDeck's
 * model of data, UI state and the clock, taught by `deck-kit/`. Results
 * recorded before it name the arm they ran on, one of
 * {@link HISTORY_ARMS}; they are kept as history, read and checked for
 * shape, and never run or scored again, since the fixture, the kit and the
 * framework they ran on are gone.
 */

/** The arm every run is prepared and scored on. */
export const ARM = "jsx" as const;

/**
 * The arms results were recorded on before {@link ARM}, as their files name
 * them. These labels are archival data, not alternate authoring modes.
 * Their matching records retain the vocabulary used when they were made.
 */
export const HISTORY_ARMS = ["today", "v2-jsx", "v2-objects"] as const;

/** An arm a results file may name: the one that runs, or one of history. */
export type Arm = typeof ARM | (typeof HISTORY_ARMS)[number];

/** Whether a value names an arm results were recorded on before {@link ARM}. */
export function isHistoryArm(value: unknown): value is (typeof HISTORY_ARMS)[number] {
  return typeof value === "string" && (HISTORY_ARMS as readonly string[]).includes(value);
}

/** Whether a value names an arm a results file may carry. */
export function isArm(value: unknown): value is Arm {
  return value === ARM || isHistoryArm(value);
}
