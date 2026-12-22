/**
 * The runner for code this repository wrote: a fixture, a recorded
 * scenario's change, a test's project. It loads the deck into this process
 * and runs the type check and the tests with this process's environment, so
 * it is never given an eval run's project; that is the sealed runner's
 * (`../evals/sealed-runner.ts`), and a dependency-cruiser rule keeps the
 * eval's scoring from importing this module.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { loadDeck } from "./load-deck.ts";
import type { CommandOutput, ProjectRunner } from "./project-runner.ts";

const run = promisify(execFile);

/**
 * A runner for a project this repository wrote.
 *
 * The environment of its commands is this process's, except for Vitest's own
 * variables, so a nested test run never mistakes itself for a worker of the
 * outer one.
 *
 * @param project - The project.
 * @param bundleFile - Where the deck's bundle is written.
 */
export function trustedRunner(project: string, bundleFile: string): ProjectRunner {
  return {
    project,
    broken: undefined,
    loadDeck: () => loadDeck(project, bundleFile),
    node: async (args): Promise<CommandOutput> => {
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")));
      try {
        const { stdout, stderr } = await run(process.execPath, [...args], {
          cwd: project,
          env,
          maxBuffer: 64 * 1024 * 1024,
        });
        return { ok: true, output: stdout + stderr };
      } catch (error: unknown) {
        const failed = error as {
          stdout?: string;
          stderr?: string;
          message?: string;
        };
        return {
          ok: false,
          output: (failed.stdout ?? "") + (failed.stderr ?? "") || (failed.message ?? String(error)),
        };
      }
    },
    close: () => Promise.resolve(),
  };
}
