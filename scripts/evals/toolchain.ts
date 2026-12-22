/**
 * The environment of the programs a run starts: the agent's session, its
 * shell commands, and the install that prepares its project. It is a module of
 * its own so that both `claude.ts` (which starts the sessions) and
 * `run-dir.ts` (which prepares the project) can use it without importing each
 * other.
 */

import { dirname } from "node:path";

/** What a session inherits from the supervisor's environment: what a terminal on this Mac would set. */
const INHERITED_VARIABLES = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TMPDIR"] as const;

/**
 * The environment of a program a run starts, the agent's shell commands and
 * the install that prepares the project alike: a short list of what a
 * terminal on this Mac would set, with the run's own home in place of the
 * supervisor's, and the real Node and pnpm in front of `PATH`.
 *
 * `node`, `pnpm` and `npm` on the supervisor's `PATH` may be a version
 * manager's shims (nodenv, asdf), which need the real home to find the
 * version they run. So the directory of the Node running the supervisor, where
 * its `npm` and a globally installed `pnpm` sit beside it, goes first and
 * resolves them without a shim. No credential is in it.
 *
 * @param home - The run's home directory for the session.
 * @param from - The supervisor's environment.
 * @param execPath - The Node binary running the supervisor.
 * @returns The environment.
 */
export function toolchainEnv(home: string, from: NodeJS.ProcessEnv = process.env, execPath: string = process.execPath): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of INHERITED_VARIABLES) {
    const value = from[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  env["HOME"] = home;
  env["PATH"] = [dirname(execPath), from["PATH"] ?? ""].filter((part) => part !== "").join(":");
  return env;
}

