/** Dependency snapshots shared by the runtime's view readers. */
import type { StateDefinition } from "./state.js";
import type { Source } from "./types.js";

/** What a read touched, with the versions it saw. */
export interface Deps {
  now: boolean;
  page: boolean;
  readonly sources: Map<Source<unknown>, number>;
  readonly states: Map<StateDefinition, number>;
}

/** An empty snapshot that a view fills as its reader touches dependencies. */
export const newDeps = (): Deps => ({ now: false, page: false, sources: new Map(), states: new Map() });

/** Something computed from a view, with what it read and when, so it can be told stale. */
export interface Tracked {
  readonly deps: Deps;
  readonly beat: number;
  readonly page: string;
}
