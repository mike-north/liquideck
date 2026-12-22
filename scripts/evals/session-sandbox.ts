/**
 * The sandbox Claude Code puts the agent's shell commands in, as the
 * settings a run's session is given (`--settings`).
 *
 * The session's permission rules decide which tools and commands it may use;
 * they cannot see what a program does once it runs, so a `node` script could
 * read any file by absolute path, connect to a local port or start
 * `osascript`. Claude Code's sandbox confines every shell command and every
 * process it starts at the operating system (Seatbelt on macOS), and these
 * settings make it hold:
 *
 * - **It is on, or the session does not start** (`failIfUnavailable`), and a
 *   command the sandbox refused is never retried outside it
 *   (`allowUnsandboxedCommands: false`). A sandboxed command still needs the
 *   session's allow rules (`autoAllowBashIfSandboxed: false`), so the
 *   commands the agent may run are the ones they were.
 * - **Reads**: everything but the supervisor's real home, the places where
 *   other users' and shared data, other volumes, apps' data and the
 *   system's keychains lie ({@link PRIVATE_ROOTS}), and the system's
 *   temporary roots, where other runs, a credential kept in a file and the
 *   supervisor's other sessions' files lie. Re-opened inside them: of the
 *   run, what the session works with (its project, the frozen deck-kit, the
 *   framework tarballs the project installs from, its home and its
 *   configuration directory, where Claude Code keeps the shell snapshot
 *   every command sources), not the baseline, the record, the transcript,
 *   the reader's or the scorer's files; the session's temporary root, pnpm's lock directory, and of
 *   the toolchain only what a command runs, inside the one Node version
 *   directory: Node's binary, the `pnpm` and `npm` links beside it and the
 *   packages they run (corepack and npm), never the version manager's shims
 *   or the rest of the home.
 * - **Writes**: the project (the session's working directory), the run's
 *   home, where pnpm keeps its store, the session's temporary root, and
 *   pnpm's lock directory. deck-kit stays frozen: its `Edit` deny rule is a
 *   write denial here too.
 * - **Network**: the npm registry only, for `pnpm add` and `npm view`, and no
 *   local port at all (`allowLocalBinding: false`), so the real apps'
 *   local services, 8372 among them, are out of reach. WebFetch and
 *   WebSearch are tools, not commands, and keep their own rules.
 * - **Apple Events** stay blocked (`allowAppleEvents: false`, the default,
 *   set so a change of default cannot open them), so `osascript` and `open`
 *   cannot drive or launch an app.
 * - **The credential** is unset for every command (`credentials.envVars`).
 *
 * Two places lie outside the run because the tools fix them. Claude Code
 * gives a sandboxed command the temporary directory under
 * `CLAUDE_CODE_TMPDIR` only when that path is short (a socket's path
 * limit), and otherwise the one every session of the user shares, which
 * holds the supervisor's sessions' files; so the session's temporary root is
 * a short directory of the run's own (`RunPaths.agentTmp`). And pnpm 12
 * keeps the locks of every store of the user in one directory,
 * `/tmp/pnpm-store-operation-locks-<uid>`, sets its mode on each install and
 * takes a lock there on every store, so a command that installs must write
 * there, and the sandbox cannot open less than the directory. The locks are
 * empty files and pnpm opens one without following a link, so what a
 * command can do there is make a pnpm of the supervisor's fail or race
 * another, not write anywhere else.
 *
 * @see https://code.claude.com/docs/en/sandboxing
 * @see https://code.claude.com/docs/en/settings
 */

import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";

import { CREDENTIAL_VARIABLES } from "./credentials.ts";
import type { RunPaths } from "./run-dir.ts";

/** The hosts a sandboxed command may reach: the npm registry, which `pnpm add`, `pnpm install` and `npm view` use. */
export const REGISTRY_HOSTS = ["registry.npmjs.org"] as const;

/**
 * The system's temporary roots, refused to a sandboxed command's reads as the
 * real home is: other runs, a credential file and other sessions' files live
 * under them. `/tmp` and `/var` are links to `/private/…`, which is what the
 * sandbox matches.
 */
export const TEMPORARY_ROOTS = ["/private/tmp", "/private/var/folders", "/private/var/tmp"] as const;

/**
 * The longest a session's temporary directory may be, in bytes, for Claude
 * Code to give it to a sandboxed command: past it, Claude Code falls back to
 * the `/tmp/claude-<uid>` every session shares.
 */
export const SESSION_TMP_MAX_BYTES = 44;

/**
 * Places a run needs nothing from, refused to a sandboxed command's reads as
 * the real home is: every user's home and `/Users/Shared`, other volumes
 * (external and network drives), apps' data for every user, and the
 * system's keychains. Claude Code's sandbox reads everywhere it is not told
 * otherwise, so these are named.
 */
export const PRIVATE_ROOTS = ["/Users", "/Volumes", "/Library/Application Support", "/Library/Keychains"] as const;

/** The commands whose packages a session runs from the toolchain. */
const TOOLCHAIN_COMMANDS = ["pnpm", "npm"] as const;

/**
 * The directory Claude Code makes its temporary directory in for a session
 * whose `CLAUDE_CODE_TMPDIR` is `root`: `root/claude-<uid>`.
 *
 * @param root - The session's `CLAUDE_CODE_TMPDIR`, as the operating system resolves it.
 * @param uid - The user the session runs as.
 */
export function sessionTmpDir(root: string, uid: number): string {
  return join(root, `claude-${String(uid)}`);
}

/** Where a run's sandbox reads and writes, every path as the operating system resolves it. */
export interface SandboxPlaces {
  /** The supervisor's real home. */
  readonly realHome: string;
  /** What a sandboxed command reads of the run: the project, deck-kit, the framework tarballs, the agent's home and configuration directory. */
  readonly runReads: readonly string[];
  /** The run's home for the agent. */
  readonly agentHome: string;
  /** The session's temporary root, its `CLAUDE_CODE_TMPDIR`. */
  readonly tmpRoot: string;
  /** pnpm's lock directory (see the module comment). */
  readonly pnpmLocks: string;
  /** What a command runs from the toolchain: Node's binary, the `pnpm` and `npm` links, and the package each runs. */
  readonly toolchain: readonly string[];
}

/** The package directory a file lies in: the path up to the directory under its last `node_modules`. */
function packageDir(file: string): string {
  const parts = file.split(sep);
  const at = parts.lastIndexOf("node_modules");
  return at === -1 ? dirname(file) : parts.slice(0, at + 2).join(sep);
}

/**
 * What a sandboxed command runs from the toolchain: the Node running the
 * supervisor, which `toolchainEnv` puts first on the session's `PATH`, the
 * `pnpm` and `npm` links beside it, which the shell must see to find them
 * there rather than on the version manager's shims, and the package each
 * link resolves into.
 *
 * @param execPath - The Node binary running the supervisor.
 */
export async function toolchainReads(execPath: string = process.execPath): Promise<string[]> {
  const node = await realpath(execPath);
  const bin = await realpath(dirname(execPath));
  const links: string[] = [];
  const packages: string[] = [];
  for (const command of TOOLCHAIN_COMMANDS) {
    const link = join(bin, command);
    if (await stat(link).then(() => true, () => false)) {
      links.push(link);
      packages.push(packageDir(await realpath(link)));
    }
  }
  return [node, ...links, ...new Set(packages)];
}

/**
 * pnpm 12's lock directory, `/tmp/pnpm-store-operation-locks-<uid>`, as the
 * operating system resolves it.
 *
 * @param uid - The user pnpm runs as.
 */
export async function pnpmLockDir(uid: number): Promise<string> {
  return join(await realpath("/tmp"), `pnpm-store-operation-locks-${String(uid)}`);
}

/**
 * Where a run's sandbox reads and writes.
 *
 * @param paths - The run, prepared: its home and temporary root exist.
 * @param realHome - The supervisor's real home.
 * @param execPath - The Node binary running the supervisor.
 * @throws Error when the session's temporary directory would be too long for Claude Code to give it to a command.
 */
export async function sandboxPlaces(paths: RunPaths, realHome: string = homedir(), execPath: string = process.execPath): Promise<SandboxPlaces> {
  const uid = process.getuid?.() ?? 0;
  const tmpRoot = await realpath(paths.agentTmp);
  const tmpDir = sessionTmpDir(tmpRoot, uid);
  if (Buffer.byteLength(tmpDir) > SESSION_TMP_MAX_BYTES) {
    throw new Error(`${tmpDir} is longer than ${String(SESSION_TMP_MAX_BYTES)} bytes, so Claude Code would give the session's commands the temporary directory every session shares.`);
  }
  return {
    realHome: await realpath(realHome),
    runReads: await Promise.all([paths.project, paths.deckKit, paths.framework, paths.agentHome, paths.agentConfig].map((place) => realpath(place))),
    agentHome: await realpath(paths.agentHome),
    tmpRoot,
    pnpmLocks: await pnpmLockDir(uid),
    toolchain: await toolchainReads(execPath),
  };
}

/** The settings a run's session is given (see the module comment). */
export interface SessionSettings {
  readonly sandbox: {
    readonly enabled: true;
    readonly failIfUnavailable: true;
    readonly allowUnsandboxedCommands: false;
    readonly autoAllowBashIfSandboxed: false;
    readonly allowAppleEvents: false;
    readonly filesystem: { readonly denyRead: readonly string[]; readonly allowRead: readonly string[]; readonly allowWrite: readonly string[] };
    readonly network: { readonly allowedDomains: readonly string[]; readonly strictAllowlist: true; readonly allowLocalBinding: false };
    readonly credentials: { readonly envVars: readonly { readonly name: string; readonly mode: "deny" }[] };
  };
}

/**
 * The agent's session settings: the sandbox, as the module comment sets it.
 *
 * @param places - Where the run's sandbox reads and writes.
 */
export function agentSettings(places: SandboxPlaces): SessionSettings {
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      allowAppleEvents: false,
      filesystem: {
        denyRead: [places.realHome, ...PRIVATE_ROOTS, ...TEMPORARY_ROOTS],
        allowRead: [...places.runReads, places.tmpRoot, places.pnpmLocks, ...places.toolchain],
        allowWrite: [places.agentHome, places.tmpRoot, places.pnpmLocks],
      },
      network: { allowedDomains: [...REGISTRY_HOSTS], strictAllowlist: true, allowLocalBinding: false },
      credentials: { envVars: CREDENTIAL_VARIABLES.map((name) => ({ name, mode: "deny" as const })) },
    },
  };
}
