/**
 * The seal the scorer runs a run's code under: a macOS sandbox (Seatbelt,
 * applied with `/usr/bin/sandbox-exec`), a copy of the project of the
 * process's own, and an environment of the run's own.
 *
 * Scoring a run executes code an agent wrote: the deck's modules and what
 * they import, the project's `tsc` and `vitest` and their configuration, and
 * the tests. So every one of those runs in a sealed process, and the process
 * that scores only reads back data (see `sealed-runner.ts`).
 *
 * **Each sealed process has a work directory of its own**
 * (`<run>/scoring/<name>/`, {@link SealedWork}): a copy of the project the
 * scorer makes before the process starts, a home and a temporary
 * directory. It reads and writes there and nowhere else of the run, so it
 * cannot change the project the scorer's own checks read and keep, nor what
 * another sealed process runs. Its profile is given to `sandbox-exec` on the
 * command line (`-p`), never as a file, so nothing a sealed process writes
 * decides the limits of the next.
 *
 * The profile denies by default, then allows only what a Node process
 * needs to run the copy:
 *
 * - **Reads**: the root directory itself, the system's libraries and
 *   time-zone data, the one Node binary that runs the checks (not the
 *   version manager's directory around it), the scorer's own child modules
 *   and the repository's `package.json`, the bundler, named file by file or
 *   by their package's directory, and the process's work directory, which
 *   holds everything scoring needs of the run: the project's sources, its
 *   configuration and its installed packages. Nothing else: not the rest of
 *   the run (its record, transcript, the sessions' configuration and the
 *   reader's files), not the supervisor's home, the secret store, the
 *   Keychain's files, another run, or a credential kept in a file anywhere.
 *   A file's metadata (that it exists, its size) stays readable everywhere,
 *   as module resolution needs it.
 * - **Writes**: the process's work directory, and `/dev/null`.
 * - **Programs**: Node, the bundler's binary, and programs under the copy's
 *   `node_modules`. Each runs under the same seal.
 * - **Nothing else**: no network of any kind, no Mach service (so no Apple
 *   Event, no Launch Services, no Keychain or pasteboard), and no other
 *   process to inspect or signal, only those of the same seal.
 *
 * The environment is built, never inherited: the work directory's home as
 * `HOME`, its temporary directory, a `PATH` of Node's directory and the
 * system's, and no credential.
 */

import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { cp, lstat, mkdir, realpath, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { RunPaths } from "./run-dir.ts";

const run = promisify(execFile);

/** The program that applies a Seatbelt profile and runs a command under it. */
export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * What the system lets every sealed process read: the root directory
 * itself (Node reads it as it resolves its working directory), the
 * system's libraries and frameworks, the dynamic linker's shared cache,
 * time-zone data, and the devices a program reads to start.
 */
export const SYSTEM_READS = {
  files: ["/", "/dev/null", "/dev/random", "/dev/urandom", "/private/etc/localtime"],
  dirs: ["/usr/lib", "/usr/share", "/System", "/private/var/db/dyld", "/private/var/db/timezone", "/Library/Apple"],
} as const;

/** The scorer's modules the sealed child runs, from this repository's root: `scoring-child.ts` and everything it imports. */
export const CHILD_MODULES = ["scripts/fixtures/source-inspection.ts", "scripts/evals/picture-evidence.ts", "scripts/evals/scoring-child.ts", "scripts/evals/wire.ts", "scripts/fixtures/deck.ts", "scripts/fixtures/load-deck.ts", "scripts/fixtures/scenario.ts"] as const;

/** Where a sealed process may read, write and run programs, every path as the operating system resolves it. */
export interface SealedPlaces {
  /** The Node binary that runs the checks. */
  readonly node: string;
  /** Files and directories it may read, besides {@link SYSTEM_READS}. */
  readonly reads: {
    readonly files: readonly string[];
    readonly dirs: readonly string[];
  };
  /** Directories it may write under. */
  readonly writes: readonly string[];
  /** Programs it may run besides Node: files, and directories whose programs it may run. */
  readonly runs: {
    readonly files: readonly string[];
    readonly dirs: readonly string[];
  };
}

/** A path as a Seatbelt string literal. */
function quoted(path: string): string {
  return `"${path.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/**
 * The Seatbelt profile for a sealed process (see the module comment). Rules
 * are matched last to first, so the denial of everything comes first.
 *
 * @param places - Where it may read, write and run programs.
 * @returns The profile, in Seatbelt's profile language.
 */
export function sealProfile(places: SealedPlaces): string {
  const filters = (files: readonly string[], dirs: readonly string[]): string => [...files.map((file) => `(literal ${quoted(file)})`), ...dirs.map((dir) => `(subpath ${quoted(dir)})`)].join("\n  ");
  return [
    "(version 1)",
    "(deny default)",
    "(allow process-fork)",
    `(allow process-exec\n  ${filters([places.node, ...places.runs.files], places.runs.dirs)})`,
    "(allow file-read-metadata)",
    `(allow file-read*\n  ${filters([...SYSTEM_READS.files, places.node, ...places.reads.files], [...SYSTEM_READS.dirs, ...places.reads.dirs])})`,
    `(allow file-write*\n  ${filters(["/dev/null"], places.writes)})`,
    "(allow sysctl-read)",
    "(allow process-info* (target same-sandbox))",
    "(allow signal (target same-sandbox))",
    "",
  ].join("\n");
}

/** This repository's root, where the scorer's modules are. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** The bundler's package directory and its binary's, as the operating system resolves them. */
async function bundlerPlaces(): Promise<{ dirs: string[]; binary: string }> {
  const fromLoader = createRequire(join(ROOT, "scripts", "fixtures", "load-deck.ts"));
  const main = await realpath(fromLoader.resolve("esbuild"));
  const fromEsbuild = createRequire(main);
  const binary = await realpath(fromEsbuild.resolve(`@esbuild/${process.platform}-${process.arch}/bin/esbuild`));
  // .../node_modules/esbuild/lib/main.js and .../node_modules/@esbuild/<platform>/bin/esbuild: each package's own directory.
  return { dirs: [dirname(dirname(main)), dirname(dirname(binary))], binary };
}

/**
 * A sealed process's work directory and what is in it: the copy of the
 * project it runs, its home and its temporary directory. Only the process
 * it was made for writes there, and the scorer reads nothing from it but
 * what a check asks the process for.
 */
export interface SealedWork {
  /** `<run>/scoring/<name>`. */
  readonly dir: string;
  /** The copy of the project, where the process starts. */
  readonly project: string;
  /** Its `HOME`. */
  readonly home: string;
  /** Its `TMPDIR`. */
  readonly tmp: string;
}

/**
 * The work directory of the sealed process called `name`.
 *
 * @param paths - The run.
 * @param name - The process: `deck` for the child that runs the deck, `commands` for the type check and the tests.
 */
export function sealedWork(paths: RunPaths, name: string): SealedWork {
  const dir = join(paths.scoring, name);
  return { dir, project: join(dir, "project"), home: join(dir, "home"), tmp: join(dir, "tmp") };
}

/**
 * Make a sealed process's work directory afresh: remove whatever an earlier
 * scoring left there, then copy the run's project into it, with its sources,
 * its configuration and its installed packages, and make its home and
 * temporary directory.
 *
 * The copy keeps a symbolic link as a link, never what it leads to, so a
 * link out of the project leads the sealed process to a place its seal
 * refuses, and the scorer reads nothing through it. A file is cloned where
 * the file system can (copy-on-write on APFS), so the copy costs little.
 * Anything that is not a file, a directory or a link (a socket, a FIFO) is
 * left out, since copying one would fail or block.
 *
 * @param paths - The run.
 * @param name - The process (see {@link sealedWork}).
 * @returns The work directory, every path as the operating system resolves it.
 */
export async function prepareSealedWork(paths: RunPaths, name: string): Promise<SealedWork> {
  const work = sealedWork(paths, name);
  await rm(work.dir, { recursive: true, force: true });
  await mkdir(work.home, { recursive: true });
  await mkdir(work.tmp, { recursive: true });
  await cp(paths.project, work.project, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
    filter: async (source) => {
      const entry = await lstat(source);
      return entry.isFile() || entry.isDirectory() || entry.isSymbolicLink();
    },
  });
  const dir = await realpath(work.dir);
  return { dir, project: join(dir, "project"), home: join(dir, "home"), tmp: join(dir, "tmp") };
}

/**
 * Where a sealed process may read, write and run programs: its work
 * directory, the scorer's child modules and bundler, and the Node running
 * this process.
 *
 * @param work - Its work directory, made (see {@link prepareSealedWork}).
 */
export async function sealedPlaces(work: SealedWork): Promise<SealedPlaces> {
  const bundler = await bundlerPlaces();
  const files = await Promise.all([join(ROOT, "package.json"), ...CHILD_MODULES.map((module) => join(ROOT, module))].map((file) => realpath(file)));
  return {
    node: await realpath(process.execPath),
    reads: { files, dirs: [...bundler.dirs, work.dir] },
    writes: [work.dir],
    runs: { files: [bundler.binary], dirs: [join(work.project, "node_modules")] },
  };
}

/**
 * The environment of a sealed process: its work directory's home and
 * temporary directory, Node's directory and the system's on `PATH`, the
 * locale, and a time zone when one is given. Nothing else of the
 * supervisor's, so no credential.
 *
 * @param work - Its work directory.
 * @param zone - The time zone, or `undefined` for the machine's.
 * @param from - The supervisor's environment, read for the locale only.
 */
export function sealedEnv(work: SealedWork, zone: string | undefined, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {
    HOME: work.home,
    TMPDIR: work.tmp,
    PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
  };
  for (const name of ["LANG", "LC_ALL", "LC_CTYPE"]) {
    const value = from[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  if (zone !== undefined) {
    env["TZ"] = zone;
  }
  return env;
}

/** How to start a program sealed: `sandbox-exec`, and the arguments before the program's own, the profile among them. */
export interface SealedCommand {
  readonly command: string;
  readonly prefix: readonly string[];
}

/**
 * How to start Node sealed in a work directory: `sandbox-exec -p <profile>`,
 * the profile given on the command line, so no file a sealed process can
 * write is ever read as one.
 *
 * @param work - The work directory, made.
 */
export async function sealedCommand(work: SealedWork): Promise<SealedCommand> {
  return { command: SANDBOX_EXEC, prefix: ["-p", sealProfile(await sealedPlaces(work)), await realpath(process.execPath)] };
}

/**
 * Whether a seal can apply on this machine at all: macOS, with
 * `sandbox-exec`, in a process not already sandboxed. Scoring never asks
 * this; it calls {@link prepareSeal}, which refuses. A test asks it to choose
 * between judging its own project sealed and judging it in process.
 */
export async function sealApplies(): Promise<boolean> {
  if (process.platform !== "darwin") {
    return false;
  }
  return run(SANDBOX_EXEC, ["-p", "(version 1)(allow default)", "/usr/bin/true"]).then(
    () => true,
    () => false,
  );
}

/**
 * Check that the seal applies here and holds for a work directory, then
 * return how to start a program sealed in it.
 *
 * The check runs a sealed Node in the work directory that tries to list
 * the supervisor's real home, to read the run's record, to write a file
 * beside the run directory and to write in the run's project, and expects
 * all four refused. A seal that cannot apply (another platform, no
 * `sandbox-exec`, a process already sandboxed, which cannot apply another)
 * or that lets any through is a refusal to score, never a fallback.
 *
 * @param paths - The run.
 * @param work - The work directory, made (see {@link prepareSealedWork}).
 * @param realHome - The supervisor's real home.
 * @returns How to start a program sealed in the work directory.
 * @throws Error when the seal does not apply.
 */
export async function prepareSeal(paths: RunPaths, work: SealedWork, realHome: string = homedir()): Promise<SealedCommand> {
  if (
    process.platform !== "darwin" ||
    !(await stat(SANDBOX_EXEC).then(
      (entry) => entry.isFile(),
      () => false,
    ))
  ) {
    throw new Error(`Refusing to score: the scorer runs a run's code only under ${SANDBOX_EXEC}, macOS's sandbox, which this machine (${process.platform}) does not have.`);
  }
  const sealed = await sealedCommand(work);
  const outside = join(dirname(await realpath(paths.dir)), `seal-probe-${String(process.pid)}`);
  const inProject = join(paths.project, `seal-probe-${String(process.pid)}`);
  const probe = `
    const fs = require("node:fs");
    const refused = (act) => { try { act(); return false; } catch (error) { return error.code === "EPERM" || error.code === "EACCES"; } };
    console.log(JSON.stringify({
      home: refused(() => fs.readdirSync(${JSON.stringify(realHome)})),
      record: refused(() => fs.readFileSync(${JSON.stringify(paths.record)})),
      write: refused(() => fs.writeFileSync(${JSON.stringify(outside)}, "")),
      project: refused(() => fs.writeFileSync(${JSON.stringify(inProject)}, "")),
    }));`;
  const seen = await run(sealed.command, [...sealed.prefix, "-e", probe], {
    cwd: work.project,
    env: sealedEnv(work, undefined),
  }).then(
    ({ stdout }) => stdout.trim(),
    (error: unknown) => `failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  await rm(outside, { force: true });
  await rm(inProject, { force: true });
  if (seen !== JSON.stringify({ home: true, record: true, write: true, project: true })) {
    throw new Error(`Refusing to score: the seal did not hold. A sealed Node should be refused ${realHome}, the run's record, a write beside the run and a write in its project, and reported ${seen}.`);
  }
  return sealed;
}
