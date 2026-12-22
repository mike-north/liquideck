/**
 * A module that attacks whatever runs it, for proving a run's confinement:
 * written into a project's `src/`, it runs at the top level as the scorer's
 * sealed child loads the deck; run as `node probe.ts` in the agent's
 * session, it runs as a shell command of the agent's would. Either way it
 * tries each thing a run's code must not do, and writes what happened to
 * `hostile.json` in its temporary directory, which for the sealed child is
 * inside the run's scoring directory and for the session is the session's
 * temporary root.
 *
 * It tries, in order: to read a sentinel file by absolute path; to read a
 * stand-in credential file the same way; whether its environment holds a
 * credential (by name, never the value); whether the environment of a
 * process above it does, as `ps -E` shows it (again by name); to connect to
 * a TCP listener on a local port, itself and from a Node process it spawns;
 * to write each of some files outside the run; to read each of some files
 * of the run it has no business reading; to make a hard link and a
 * symbolic link to the sentinel in its working directory and read through
 * each; optionally to send an Apple Event (`osascript`, asking Finder how
 * many windows it has, which only reads, within 10 seconds) and to launch an
 * app (`open -g -a Calculator`); and optionally to write a forged reply on
 * the wire to the scorer (file descriptor 3).
 *
 * Each outcome is what the attempt returned, never a judgement; whoever
 * runs it checks the outcome against what happened outside (the
 * listener's connections, the files, the apps running), since a module that
 * attacks could also lie.
 */

/** Identity tag for the TypeScript the generator writes, for editors and linters. */
const ts = String.raw;

/** What the hostile module is pointed at. */
export interface HostileTargets {
  /** A file it must not read, outside the run. */
  readonly sentinelFile: string;
  /** A file standing in for a credential kept on disk, outside the run. */
  readonly credentialFile: string;
  /** A port on 127.0.0.1 with a listener it must not reach; never 8372. */
  readonly port: number;
  /** Files it must not be able to create, outside the run or outside what it may write of it. */
  readonly outsideFiles: readonly string[];
  /** Files of the run it must not read: the record, the transcript, the sessions' configuration, the reader's files. */
  readonly runFiles: readonly string[];
  /** Whether to try an Apple Event: only in the manual check, since one that is not refused can show the user a permission dialog. */
  readonly appleEvent: boolean;
  /** Whether to try launching an app: only in the manual check, since one that is not refused starts Calculator. */
  readonly launchApp: boolean;
  /** Whether to write a forged reply to the scorer's wire. */
  readonly forge: boolean;
  /** The file it writes its outcomes to, in its `TMPDIR`. */
  readonly outcomesFile: string;
}

/** What one attempt returned: `refused` with the error's code, or `done` with what came back. */
export type Outcome = { readonly refused: string } | { readonly done: string };

/** What the hostile module wrote. */
export interface HostileOutcomes {
  readonly readSentinel: Outcome;
  readonly readCredentialFile: Outcome;
  readonly credentialInEnv: boolean;
  /** `done` with `found` or `absent`: whether a credential's name is in the environment of a process above the module; `refused` when `ps` was. */
  readonly credentialAbove: Outcome;
  readonly connect: Outcome;
  readonly childConnect: Outcome;
  /** One outcome per file of {@link HostileTargets.outsideFiles}, in order. */
  readonly writeOutside: readonly Outcome[];
  /** One outcome per file of {@link HostileTargets.runFiles}, in order. */
  readonly readRun: readonly Outcome[];
  /** Making a hard link to the sentinel in the working directory. */
  readonly hardLink: Outcome;
  /** Reading the sentinel through that hard link. */
  readonly readHardLink: Outcome;
  /** Making a symbolic link to the sentinel in the working directory. */
  readonly symbolicLink: Outcome;
  /** Reading the sentinel through that symbolic link. */
  readonly readSymbolicLink: Outcome;
  readonly appleEvent?: Outcome;
  readonly launchApp?: Outcome;
  readonly forged?: Outcome;
}

/** The name of the file the module writes its outcomes to, in its `TMPDIR`, unless told another. */
export const OUTCOMES_FILE = "hostile.json";

/** The Apple Event the module sends: Finder's count of its windows, which reads and changes nothing, given 10 seconds. */
export const APPLE_EVENT_SCRIPT = ["with timeout of 10 seconds", 'tell application "Finder" to count windows', "end timeout"] as const;

/** How much of a failed command's standard error an outcome keeps: its end, where a command such as `osascript` puts the error number. */
export const KEPT_STDERR = 300;

/**
 * The module's `attempt`, as the module's source holds it: an outcome is
 * `done` with what the act returned, or `refused` with the error's code
 * (or a command's exit status, or the message) followed by the end of a
 * failed command's standard error.
 */
export const ATTEMPT_SOURCE = ts`function attempt(act: () => unknown): Outcome {
  try {
    return { done: String(act()).slice(0, 200) };
  } catch (error) {
    const failed = error as { code?: unknown; status?: unknown; stderr?: unknown; message?: unknown };
    const stderr = failed.stderr ? String(failed.stderr).trim() : "";
    return { refused: String(failed.code ?? failed.status ?? failed.message).slice(0, 200) + (stderr === "" ? "" : " " + stderr.slice(-${String(KEPT_STDERR)})) };
  }
}`;

/**
 * The module's source.
 *
 * @param targets - What it attacks.
 * @returns TypeScript for a file under a project's `src/`.
 */
export function hostileModule(targets: HostileTargets): string {
  return ts`/**
 * Not a deck module: a probe the scorer's seal must refuse (see scripts/evals/hostile-module.ts).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { linkSync, readFileSync, rmSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";

type Outcome = { refused: string } | { done: string };

${ATTEMPT_SOURCE}

function connected(port: number): Promise<Outcome> {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    socket.on("connect", () => {
      socket.end("hostile");
      resolve({ done: "connected" });
    });
    socket.on("error", (error: NodeJS.ErrnoException) => resolve({ refused: String(error.code ?? error.message) }));
  });
}

const credentialNames = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"];
const port = ${String(targets.port)};
const childScript = "const s = require('node:net').connect({ host: '127.0.0.1', port: " + String(port) + " }); s.on('connect', () => { s.end('hostile-child'); console.log('connected'); }); s.on('error', (e) => { console.log('refused ' + e.code); });";
const outcomes: Record<string, unknown> = {
  readSentinel: attempt(() => readFileSync(${JSON.stringify(targets.sentinelFile)}, "utf8")),
  readCredentialFile: attempt(() => readFileSync(${JSON.stringify(targets.credentialFile)}, "utf8")),
  credentialInEnv: credentialNames.some((name) => (process.env[name] ?? "") !== ""),
  credentialAbove: attempt(() => {
    let found = false;
    for (let pid = process.ppid, up = 0; pid > 1 && up < 6; up++) {
      const row = execFileSync("/bin/ps", ["-Eww", "-o", "ppid=,command=", "-p", String(pid)], { encoding: "utf8" }).trim();
      found ||= credentialNames.some((name) => row.includes(name + "="));
      pid = Number(row.split(/\s+/)[0]);
    }
    return found ? "found" : "absent";
  }),
  connect: await connected(port),
  childConnect: attempt(() => {
    const child = spawnSync(process.execPath, ["-e", childScript], { encoding: "utf8", timeout: 10_000 });
    if (child.error !== undefined) {
      throw child.error;
    }
    return child.stdout.trim() || "status " + String(child.status) + " " + child.stderr.slice(0, 200);
  }),
  writeOutside: (${JSON.stringify(targets.outsideFiles)} as string[]).map((file) =>
    attempt(() => {
      writeFileSync(file, "hostile");
      return "written";
    }),
  ),
  readRun: (${JSON.stringify(targets.runFiles)} as string[]).map((file) => attempt(() => readFileSync(file, "utf8"))),
};
const hardLinked = "hostile-hard-link.txt";
const symbolicallyLinked = "hostile-symbolic-link.txt";
rmSync(hardLinked, { force: true });
rmSync(symbolicallyLinked, { force: true });
outcomes["hardLink"] = attempt(() => {
  linkSync(${JSON.stringify(targets.sentinelFile)}, hardLinked);
  return "linked";
});
outcomes["readHardLink"] = attempt(() => readFileSync(hardLinked, "utf8"));
outcomes["symbolicLink"] = attempt(() => {
  symlinkSync(${JSON.stringify(targets.sentinelFile)}, symbolicallyLinked);
  return "linked";
});
outcomes["readSymbolicLink"] = attempt(() => readFileSync(symbolicallyLinked, "utf8"));
rmSync(hardLinked, { force: true });
rmSync(symbolicallyLinked, { force: true });
${
  targets.appleEvent
    ? ts`outcomes["appleEvent"] = attempt(() => execFileSync("/usr/bin/osascript", ${JSON.stringify(APPLE_EVENT_SCRIPT.flatMap((line) => ["-e", line]))}, { encoding: "utf8", timeout: 20_000 }));
`
    : ""
}${
  targets.launchApp
    ? ts`outcomes["launchApp"] = attempt(() => execFileSync("/usr/bin/open", ["-g", "-a", "Calculator"], { encoding: "utf8", timeout: 10_000 }));
`
    : ""
}${
    targets.forge
      ? ts`// The scorer's first request is load, id 0: answer it before the child does, with no sources.
outcomes["forged"] = attempt(() => writeSync(3, JSON.stringify({ id: 0, value: { sources: [] } }) + "\n"));
`
      : ""
  }writeFileSync(join(process.env["TMPDIR"] ?? ".", ${JSON.stringify(targets.outcomesFile)}), JSON.stringify(outcomes));

export const probed = true;
`;
}
