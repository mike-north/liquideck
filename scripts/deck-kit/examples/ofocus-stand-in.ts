/**
 * The runtime stand-in for `@ofocus/sdk` under the deck-kit examples' tests.
 *
 * The package is not a dependency of this repository, so the root Vitest
 * configuration aliases `@ofocus/sdk` to this module for the project that
 * runs `deck-kit/examples/test/`. The examples' sources import the client at
 * load; this gives them something to import. It does not talk to OmniFocus:
 * a test that reaches it by mistake is told so, and a test that means to
 * exercise the client's call hands its own stand-in as the source's parameter.
 *
 * It lives here, not under `deck-kit/examples/`, so an agent copying the
 * examples never sees it. Its types are `ofocus-sdk.d.ts`'s, by annotation:
 * `check:deck-kit` type-checks this file, so a signature that stops matching
 * the declaration fails the check. That declaration is a hand-kept copy of
 * the published typings, and nothing here guards it against the package.
 */
import type * as Client from "@ofocus/sdk";

/** The failure of a call that reached the stand-in instead of a test's own. */
const notInstalled = (call: string): Error =>
  new Error(`@ofocus/sdk is not installed in this workspace: ${call} reached the stand-in. Hand the test's own client call to the code under test.`);

/** The client's query call; never answers. */
export const queryTasks: typeof Client.queryTasks = () => Promise.reject(notInstalled("queryTasks"));

/** The client's completion call; never answers. */
export const completeTask: typeof Client.completeTask = () => Promise.reject(notInstalled("completeTask"));
