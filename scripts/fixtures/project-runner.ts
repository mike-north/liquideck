/**
 * How a check runs a project's own code: its deck, and its type check and
 * tests. A check never starts the project's code itself; it asks a
 * {@link ProjectRunner}, which decides where that code runs.
 *
 * Two runners exist, for two kinds of project. `./trusted-runner.ts` runs a
 * project in the calling process and with its environment, for code this
 * repository wrote: the fixtures, the recorded scenarios and the tests.
 * `../evals/sealed-runner.ts` runs an eval run's project, which an agent
 * wrote, in a child process under a macOS sandbox, with the run's own home
 * and no credential, and reads back only data. The eval's scoring cannot
 * reach the trusted runner (a dependency-cruiser rule), so an agent's
 * project has no path that runs it unsealed.
 */
import type { LoadedDeck } from "./deck.ts";

/** What a command run in the project gave: whether it exited 0, and what it wrote. */
export interface CommandOutput {
  readonly ok: boolean;
  readonly output: string;
}

/** Runs one project's code for the checks (see the module comment). */
export interface ProjectRunner {
  /** The project, as the runner's processes see it. */
  readonly project: string;
  /**
   * Bundle the project's `src/` and load its deck, its sources, its test
   * deck and its projection (see `./load-deck.ts`).
   *
   * @throws Error when the project's deck cannot be loaded.
   */
  loadDeck(): Promise<LoadedDeck>;
  /**
   * Run the Node that runs the checks, with arguments, in the project.
   *
   * @param args - Node's arguments: a script and its own.
   */
  node(args: readonly string[]): Promise<CommandOutput>;
  /**
   * Why nothing more the runner reports can be believed, once something it
   * read broke the runner's own protocol; `undefined` while it holds. A
   * check that drove the deck through a runner that broke is a failure,
   * whatever the deck seemed to show.
   */
  readonly broken: string | undefined;
  /** Stop whatever the runner started. */
  close(): Promise<void>;
}
