/**
 * The run directory: everything one eval run needs, outside this repository.
 *
 * A run hands the user's agent a project that must behave like a real
 * user's: it installs packages from the registry, `pnpm run check` runs
 * without a word about installs, and nothing of this repository or of the
 * supervisor is in the room. A work copy under the workspace's `temp/` could
 * do none of that: pnpm took it for a member of this workspace and refused
 * every install, its `node_modules` was a link to the fixture's, and Claude
 * Code walking up from it found this repository. So a run lives in a
 * directory of its own, by default under the system's temporary directory:
 *
 * - `framework/`: this checkout's framework packages packed as tarballs, as
 *   npm would serve them, so the project installs the framework under test
 *   and never a registry copy of it.
 * - `project/`: the fixture as a standalone project, made by the same
 *   function that makes deck-kit's starter (`scripts/starter/starter.ts`),
 *   so a run of the starter's fixture starts where a user does. Its
 *   framework dependencies name versions, as a user's would, and its
 *   `tsconfig.json` holds the workspace's base options itself, since the
 *   `extends` path that reached them from `fixtures/` reaches nothing from
 *   here. Beside it the run adds only the lines of its
 *   `pnpm-workspace.yaml` that point the framework at the tarballs. It is
 *   installed, with a lockfile of its own. This is where the agent works.
 *   Nothing in it, or in the frozen deck-kit, says the project is being
 *   measured: what keeps a run off the user's real apps is the session's
 *   permissions and the supervisor's persona, never a line the agent reads.
 * - `baseline/`: the project as the agent first saw it, without
 *   `node_modules`, so the agent's change is the difference between the two.
 * - `deck-kit/`: a copy of the repository's `deck-kit/` plugin, frozen for
 *   the run, loaded with `--plugin-dir`, so the run measures the plugin as it
 *   was when it started and no session path leads back into this
 *   repository.
 * - `claude-config/`: the agent's `CLAUDE_CONFIG_DIR`, empty at the start,
 *   so the supervisor's own instructions, rules, skills, plugins and MCP
 *   servers are not loaded; and `reader/claude-config/` for the reader,
 *   apart from the agent's so nothing the agent's session remembered about
 *   the project reaches it.
 * - `scoring/`: the sealed processes' work directories, each with a copy of
 *   the project, a home and a temporary directory of its own, made afresh
 *   for every scoring (see `seal.ts`). Nothing the scorer reads or runs is
 *   kept there.
 * - `run.json`: the run's record (see {@link RunRecord}), and
 *   `transcript.jsonl`, every message of every turn.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import { IGNORED_DIRS } from "../fixtures/workdir.ts";
import { frameworkPackages, standaloneProject, writeProjectFiles } from "../starter/starter.ts";
import { ARM } from "./arms.ts";
import { toolchainEnv } from "./toolchain.ts";
import type { Arm } from "./arms.ts";
import type { AgentScenario } from "./scenario.ts";
import { freezeWholeDeckReader } from "./whole-deck-reader.ts";

const run = promisify(execFile);

/** Identity tag for the YAML the prepare step writes, for editors and linters. */
const yaml = String.raw;

/** Where runs go when the supervisor names no directory. */
export const DEFAULT_RUNS_DIR = join(tmpdir(), "liquideck-runs");

/** The places inside a run directory. */
export interface RunPaths {
  /** The run directory itself. */
  readonly dir: string;
  /** The framework tarballs. */
  readonly framework: string;
  /** The project the agent works in. */
  readonly project: string;
  /** The project as the agent first saw it. */
  readonly baseline: string;
  /** The frozen copy of deck-kit. */
  readonly deckKit: string;
  /** The agent's Claude Code configuration directory. */
  readonly agentConfig: string;
  /**
   * The agent's home directory: what `~`, `$HOME` and `homedir()` name in its
   * session, and so where pnpm keeps its store and caches and where the
   * secret store would be. The project is installed under it too, so the
   * session finds the store it installed from.
   */
  readonly agentHome: string;
  /** Where the reader's dispatch keeps its configuration, prompt and reply. */
  readonly reader: string;
  /**
   * The agent's session's temporary root, its `CLAUDE_CODE_TMPDIR`: the one
   * place of the run outside the run directory, a short directory under
   * `/tmp` named from the run directory, since Claude Code gives a
   * sandboxed command its own temporary directory only on a short path
   * (see `session-sandbox.ts`).
   */
  readonly agentTmp: string;
  /** The reader's Claude Code configuration directory. */
  readonly readerConfig: string;
  /** The reader's home directory, apart from the agent's. */
  readonly readerHome: string;
  /** The sealed processes' work directories (see `seal.ts`). */
  readonly scoring: string;
  /** The run's record. */
  readonly record: string;
  /** Every message of every turn, one JSON object per line. */
  readonly transcript: string;
}

/**
 * The agent's session's temporary root for the run directory at `dir`: a
 * directory under `/tmp` named from a hash of `dir`, so it is the run's own,
 * and short enough, with the `claude-<uid>` Claude Code puts in it, that a
 * sandboxed command is given it.
 */
function sessionTmpRoot(dir: string): string {
  return join("/tmp", `ldk-${createHash("sha256").update(dir).digest("hex").slice(0, 8)}`);
}

/**
 * A physical absolute path, including a not-yet-created suffix. Prepare
 * needs the identity before creating the run: resolving the closest existing
 * ancestor keeps symlinks out of HOME and pnpm's persisted store path.
 * Only absence permits walking upward; a permission error must propagate.
 */
function physicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(path) === path) {
      throw error;
    }
    return join(physicalPath(dirname(path)), basename(path));
  }
}

/**
 * The run's physical identity and the paths derived from it. Prepare,
 * every turn and the scorer use this same spelling, whether callers supply
 * a relative path or a symlink. The run need not exist yet.
 */
export function runPaths(dir: string): RunPaths {
  dir = physicalPath(resolve(dir));
  return {
    dir,
    framework: join(dir, "framework"),
    project: join(dir, "project"),
    baseline: join(dir, "baseline"),
    deckKit: join(dir, "deck-kit"),
    agentConfig: join(dir, "claude-config"),
    agentHome: join(dir, "home"),
    agentTmp: sessionTmpRoot(dir),
    reader: join(dir, "reader"),
    readerConfig: join(dir, "reader", "claude-config"),
    readerHome: join(dir, "reader", "home"),
    scoring: join(dir, "scoring"),
    record: join(dir, "run.json"),
    transcript: join(dir, "transcript.jsonl"),
  };
}

/** The end instant and digest pin the separately retained filesystem manifest. */
export interface SubjectEnd {
  readonly at: string;
  readonly manifestSha256: string;
  /** One-based position of the turn that published this snapshot, absent in older evidence. */
  readonly turnNumber?: number;
}

/** A prepared run uses claims that survive any launched attempt without a clean publication. @internal */
export const TURN_CLAIM_PROTOCOL = "clean-publication-v1";

/** One turn of the agent's session: the user's line and what Claude Code reported for it. */
export interface TurnRecord {
  /** What the user said, verbatim. */
  readonly line: string;
  /** When the turn started, as an ISO date. */
  readonly startedAt: string;
  /** How long the turn took, wall clock, in ms. */
  readonly durationMs: number;
  /**
   * What the session has cost so far, this turn included, in US dollars, as
   * Claude Code reported it. A resumed session reports its running total,
   * not the turn's own cost, so the run's cost is the last turn's figure and
   * a turn's own cost is the difference from the turn before.
   */
  readonly costUsd: number;
  /**
   * How many model turns the session took in this turn, as Claude Code
   * reported it. It counts only the top-level agent's turns; the turns of
   * subagents it dispatched are not included.
   */
  readonly modelTurns: number;
  /** Whether Claude Code reported the turn as an error. */
  readonly isError: boolean;
}

/** The run's record, kept in `run.json` and read when the results are filled. */
export interface RunRecord {
  /** Absent in earlier runners, which could release the claim without a clean publication. */
  readonly turnClaimProtocol?: typeof TURN_CLAIM_PROTOCOL;
  /** Digest of the separately frozen prospective whole-deck reader context; never inferred from current files. */
  readonly readerContextSha256?: string;
  /** The scenario the run is of. */
  readonly scenario: string;
  /**
   * The arm the run is on: {@link ARM} for every run prepared now; a run
   * prepared before names the arm of history it was on, and is not scored.
   */
  readonly arm: Arm;
  /** The fixture the project was prepared from. */
  readonly fixture: string;
  /** When the run directory was prepared, as an ISO date. */
  readonly preparedAt: string;
  /** The commit of this repository the framework and deck-kit were taken from. */
  readonly commit: string;
  /** The agent's session, once the first turn has started it. */
  readonly sessionId?: string;
  /** The Claude Code version the session ran, from its first message. */
  readonly claudeCodeVersion?: string;
  /** The model the session ran, from its first message. */
  readonly model?: string;
  /** Filesystem evidence captured after the latest clean subject turn, required for prospective grading. */
  readonly subjectEnd?: SubjectEnd;
  /** Every turn, in order. */
  readonly turns: readonly TurnRecord[];
  /** Present when the run was relabelled to the scenario above after it ran (see {@link relabelRecord}). */
  readonly relabelled?: Relabelling;
}

/** What a relabelled run was labelled before, why it was relabelled, and when. */
export interface Relabelling {
  readonly from: { readonly scenario: string };
  readonly reason: string;
  /** When, as an ISO date. */
  readonly at: string;
}

/**
 * A run's record labelled with another scenario, for a run that was driven
 * as that scenario but prepared under another label (a run prepared before
 * its scenario existed).
 *
 * A run is that scenario's run only if it was driven and started as one, so
 * the label moves only when every turn sent was the scenario's sentence of
 * the same number, and the project was prepared from the scenario's fixture. A
 * sentence's trailing whitespace is not part of it: a sentence read from a
 * file keeps the file's closing newline, and one typed for `turn.ts` does
 * not. The record keeps what it was labelled before, and why.
 *
 * @param record - The run's record.
 * @param scenario - The scenario the run was driven as.
 * @param reason - Why the run carries the wrong label.
 * @param at - When it is relabelled, as an ISO date.
 * @throws Error when the run was not driven as the scenario, already carries
 * that label, was on an arm of history, or no reason is given.
 */
export function relabelRecord(record: RunRecord, scenario: AgentScenario, reason: string, at: string): RunRecord {
  if (reason.trim() === "") {
    throw new Error("relabelling a run needs a reason, which its record keeps.");
  }
  if (record.arm !== ARM) {
    throw new Error(`the run was on the ${record.arm} arm, which is kept as history; only a run on the ${ARM} arm is relabelled.`);
  }
  if (record.scenario === scenario.name) {
    throw new Error(`the run is already a ${scenario.name} run.`);
  }
  if (record.fixture !== scenario.fixture) {
    throw new Error(`the run's project was prepared from ${record.fixture}, and ${scenario.name} starts from ${scenario.fixture}.`);
  }
  if (record.turns.length > scenario.sentences.length) {
    throw new Error(`the run has ${String(record.turns.length)} turns, and ${scenario.name} has ${String(scenario.sentences.length)} sentences.`);
  }
  for (const [index, turn] of record.turns.entries()) {
    if (turn.line.trimEnd() !== scenario.sentences[index]?.trimEnd()) {
      throw new Error(`turn ${String(index + 1)} was not ${scenario.name}'s sentence ${String(index + 1)}.`);
    }
  }
  return { ...record, scenario: scenario.name, relabelled: { from: { scenario: record.scenario }, reason, at } };
}

/**
 * Read a run's record. A record written before runs had arms names none;
 * every such run was on the `today` arm of history, so it is read as that.
 */
export async function readRunRecord(paths: RunPaths): Promise<RunRecord> {
  const record = JSON.parse(await readFile(paths.record, "utf8")) as Omit<RunRecord, "arm"> & { arm?: Arm };
  return { ...record, arm: record.arm ?? "today" };
}

/** Write a run's record. */
export async function writeRunRecord(paths: RunPaths, record: RunRecord): Promise<void> {
  await writeFile(paths.record, `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * The environment for a tool run inside the project, such as pnpm: the
 * caller's, without what an enclosing pnpm script or Vitest run sets, so the
 * tool behaves as it would in the user's own terminal.
 */
export function toolEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(from).filter(([key]) => !/^(npm_|pnpm_|VITEST|INIT_CWD$)/i.test(key)));
}

/**
 * Run pnpm in a directory, as the user would in a terminal there.
 *
 * @param cwd - The directory.
 * @param args - pnpm's arguments.
 * @param env - The environment; the caller's without what a pnpm script sets, unless given.
 */
export async function pnpm(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv = toolEnv()): Promise<{ ok: boolean; output: string }> {
  try {
    const { stdout, stderr } = await run("pnpm", [...args], { cwd, env, maxBuffer: 64 * 1024 * 1024 });
    return { ok: true, output: stdout + stderr };
  } catch (error: unknown) {
    const failed = error as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, output: (failed.stdout ?? "") + (failed.stderr ?? "") || (failed.message ?? String(error)) };
  }
}

/** A framework package as the run installs it. */
export interface PackedPackage {
  /** The package's name, `@liquideck/core`. */
  readonly name: string;
  /** Its version, which the project's `package.json` names. */
  readonly version: string;
  /** The tarball's file name inside `framework/`. */
  readonly tarball: string;
}

/**
 * Pack every publishable package under `packages/` into `framework/`, as
 * `pnpm publish` would: `workspace:` ranges become the versions they name.
 *
 * @param root - This repository's root, with the packages built.
 * @param framework - Where the tarballs go.
 * @returns One entry per package, by name.
 * @throws Error when a package has not been built, since its tarball would
 * carry no code.
 */
export async function packFramework(root: string, framework: string): Promise<Map<string, PackedPackage>> {
  await mkdir(framework, { recursive: true });
  const packed = new Map<string, PackedPackage>();
  for (const { name, version, dir } of await frameworkPackages(root)) {
    if (!(await stat(join(dir, "dist")).then(() => true, () => false))) {
      throw new Error(`${name} has not been built; run pnpm run build first.`);
    }
    const packing = await pnpm(dir, ["pack", "--pack-destination", framework]);
    const tarball = packing.output.trim().split("\n").at(-1) ?? "";
    if (!packing.ok || !tarball.endsWith(".tgz")) {
      throw new Error(`pnpm pack failed for ${name}:\n${packing.output}`);
    }
    packed.set(name, { name, version, tarball: relative(framework, tarball) });
  }
  return packed;
}

/**
 * The project's `pnpm-workspace.yaml`: the framework from the tarballs, in
 * place of the registry's, above the settings the standalone project carries
 * itself (see `standaloneWorkspaceSettings`), which are kept as they are.
 *
 * @param packed - The framework's tarballs.
 * @param own - The project's own `pnpm-workspace.yaml`, or `undefined` when it has none.
 */
function workspaceYaml(packed: ReadonlyMap<string, PackedPackage>, own: string | undefined): string {
  const overrides = [...packed.values()].map((pkg) => `  '${pkg.name}': file:../framework/${pkg.tarball}`).join("\n");
  return yaml`# The LiquiDeck framework under test, packed from the repository it was
# prepared from, in place of the registry's.
overrides:
${overrides}
${own ?? ""}`;
}

/** Copy a project directory, leaving out installed dependencies and build output. */
async function copyProject(from: string, to: string): Promise<void> {
  await cp(from, to, { recursive: true, filter: (source) => !IGNORED_DIRS.includes(relative(from, source).split(sep)[0] ?? "") });
}

/**
 * Prepare a run directory for a scenario: pack the framework, make the
 * scenario's fixture a standalone installed project, keep its baseline,
 * copy deck-kit, and make the empty configuration directories.
 *
 * @param root - This repository's root, with the packages built.
 * @param scenario - The scenario the run is of.
 * @param dir - The run directory; must not exist, and must lie outside the
 * repository and outside the supervisor's home directory.
 * @param realHome - The supervisor's home directory, which the agent is
 * refused and a run directory may not lie under.
 * @returns The run's paths.
 * @throws Error when the directory
 * exists or lies inside the repository or the home directory, a package is not built, or the
 * install fails.
 */
export async function prepareRun(root: string, scenario: AgentScenario, dir: string, realHome: string = homedir()): Promise<RunPaths> {
  const { fixture } = scenario;
  const paths = runPaths(dir);
  const fromRoot = relative(physicalPath(resolve(root)), paths.dir);
  if (!fromRoot.startsWith("..") && !isAbsolute(fromRoot)) {
    throw new Error(`${paths.dir} is inside the repository; a run directory must lie outside it, or pnpm and Claude Code find the repository from it.`);
  }
  const fromHome = relative(physicalPath(resolve(realHome)), paths.dir);
  if (!fromHome.startsWith("..") && !isAbsolute(fromHome)) {
    throw new Error(`${paths.dir} is inside ${realHome}, the home directory the agent's file tools are refused (agentDeniedTools); a run there could not read its own project. Put the run directory outside it, such as under the system's temporary directory.`);
  }
  if (await stat(paths.dir).then(() => true, () => false)) {
    throw new Error(`${paths.dir} already exists; a run directory holds one run, so name a new one.`);
  }
  await mkdir(dirname(paths.dir), { recursive: true });
  const packed = await packFramework(root, paths.framework);

  const fixtureDir = join(root, "fixtures", fixture);
  const versions = new Map([...packed.values()].map((pkg) => [pkg.name, pkg.version]));
  const project = await standaloneProject(fixtureDir, versions);
  await writeProjectFiles(paths.project, project);
  await writeFile(join(paths.project, "pnpm-workspace.yaml"), workspaceYaml(packed, project.get("pnpm-workspace.yaml")?.toString("utf8")));
  // Installed under the run's own home, as the session will run, so the store and caches it fills are the ones the session uses and neither touches the supervisor's.
  await mkdir(paths.agentHome, { recursive: true });
  const installed = await pnpm(paths.project, ["install"], toolchainEnv(paths.agentHome));
  if (!installed.ok) {
    throw new Error(`pnpm install failed in ${paths.project}:\n${installed.output}`);
  }
  await copyProject(paths.project, paths.baseline);

  await cp(join(root, "deck-kit"), paths.deckKit, { recursive: true });
  const readerScope = scenario.grading === "whole-deck" && scenario.study !== undefined ? await freezeWholeDeckReader(paths, scenario) : undefined;
  await mkdir(paths.agentConfig, { recursive: true });
  await mkdir(paths.agentTmp, { recursive: true, mode: 0o700 });
  await mkdir(paths.readerConfig, { recursive: true });
  await mkdir(paths.readerHome, { recursive: true });
  const { stdout: commit } = await run("git", ["rev-parse", "HEAD"], { cwd: root });
  await writeRunRecord(paths, { scenario: scenario.name, arm: ARM, fixture, preparedAt: new Date().toISOString(), commit: commit.trim(), turnClaimProtocol: TURN_CLAIM_PROTOCOL, turns: [], ...(readerScope === undefined ? {} : { readerContextSha256: readerScope.contextSha256 }) });
  return paths;
}
