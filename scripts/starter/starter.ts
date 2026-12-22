/**
 * The starter: the project a user's agent copies to begin a deck, and the
 * project every eval run starts from, made from one source.
 *
 * The source is the frozen fixture `fixtures/counter-only` (see
 * `docs/fixtures.md`). Inside this workspace its framework dependencies are
 * `workspace:^` links and its `tsconfig.json` extends the workspace's base,
 * so it cannot be copied out as it is. {@link standaloneProject} makes it a
 * project that stands alone: every `workspace:` dependency named by the
 * version this checkout's package declares, the base options folded into
 * its `tsconfig.json`, and the workspace's install settings for its members
 * in a `pnpm-workspace.yaml` of its own. Nothing else changes.
 *
 * Two places take that project:
 *
 * - deck-kit's `start-a-project` skill carries it as files, under
 *   {@link STARTER_DIR}, for the user's agent to copy. `pnpm run fix:starter`
 *   writes them and `pnpm run check:starter` fails when they differ from
 *   what the fixture makes, so the copy a user gets cannot drift from the
 *   fixture. The release's `version-packages` script runs `fix:starter`
 *   after `changeset version`, so the versions it names are the ones being
 *   released.
 * - an eval run's prepare step (`scripts/evals/run-dir.ts`) writes it as the
 *   project the agent works in, and adds only what an eval needs beside it.
 *
 * So the eval measures the start a user gets.
 */
import { mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, parse, relative, resolve, sep } from "node:path";

import { IGNORED_DIRS } from "../fixtures/workdir.ts";
import { isRecord } from "../fixtures/scenario.ts";

/** The fixture the starter is made from. */
export const STARTER_FIXTURE = "counter-only";

/** Where deck-kit carries the starter, relative to the workspace root. */
export const STARTER_DIR = "deck-kit/skills/start-a-project/starter";

/** A publishable framework package of this checkout: one a user project can depend on. */
export interface FrameworkPackage {
  /** The package's name, `@liquideck/core`. */
  readonly name: string;
  /** The version its `package.json` declares: the one released, or about to be. */
  readonly version: string;
  /** Its directory. */
  readonly dir: string;
}

/**
 * Every publishable package under `packages/`, in directory order. A package
 * marked `private` is never published, so no user project can name it.
 *
 * @param root - The workspace root.
 */
export async function frameworkPackages(root: string): Promise<FrameworkPackage[]> {
  const packagesDir = join(root, "packages");
  const packages: FrameworkPackage[] = [];
  for (const entry of (await readdir(packagesDir, { withFileTypes: true })).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = join(packagesDir, entry.name);
    const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as { name: string; version: string; private?: boolean };
    if (manifest.private !== true) {
      packages.push({ name: manifest.name, version: manifest.version, dir });
    }
  }
  return packages;
}

/**
 * A project's `package.json` as a user's: every `workspace:` dependency
 * named as `^<version>`, the version this checkout declares for it. A
 * dependency that is not a workspace link is kept as written.
 *
 * @param manifest - The fixture's `package.json`, parsed.
 * @param versions - Each framework package's version, by name.
 */
export function standaloneManifest(manifest: Record<string, unknown>, versions: ReadonlyMap<string, string>): Record<string, unknown> {
  const result = { ...manifest };
  for (const field of ["dependencies", "devDependencies"]) {
    const ranges = manifest[field];
    if (isRecord(ranges)) {
      result[field] = Object.fromEntries(
        Object.entries(ranges).map(([name, range]) => {
          const version = versions.get(name);
          return [name, typeof range === "string" && range.startsWith("workspace:") && version !== undefined ? `^${version}` : range];
        }),
      );
    }
  }
  return result;
}

/**
 * A project's `tsconfig.json` with the file it extends folded in, when that
 * file lies outside the project: the base's options first, the project's
 * over them, as `extends` would have merged them. A `tsconfig.json` that
 * extends nothing, or a file inside the project, is kept as it is.
 *
 * @param projectDir - The project's directory, which `extends` is relative to.
 * @param tsconfig - Its `tsconfig.json`, parsed.
 */
export async function standaloneTsconfig(projectDir: string, tsconfig: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { extends: extended, ...own } = tsconfig;
  if (typeof extended !== "string") {
    return tsconfig;
  }
  const basePath = resolve(projectDir, extended);
  if (!relative(projectDir, basePath).startsWith("..")) {
    return tsconfig;
  }
  const base = JSON.parse(await readFile(basePath, "utf8")) as Record<string, unknown>;
  const options = { ...(isRecord(base["compilerOptions"]) ? base["compilerOptions"] : {}), ...(isRecord(own["compilerOptions"]) ? own["compilerOptions"] : {}) };
  return { ...(typeof base["$schema"] === "string" ? { $schema: base["$schema"] } : {}), ...own, compilerOptions: options };
}

/** pnpm's file of a workspace's settings, which pnpm finds by walking up from where it runs. */
const WORKSPACE_FILE = "pnpm-workspace.yaml";

/**
 * The workspace settings that decide how a member's own dependencies
 * install, which a member gets from the workspace and a standalone project
 * must carry itself: `allowBuilds`, which packages may run their install
 * scripts. Without it pnpm refuses a dependency's script and the install
 * fails.
 */
const INSTALL_SETTINGS = ["allowBuilds"] as const;

/**
 * The top-level block of a key in a `pnpm-workspace.yaml`, as written: the
 * comment lines just above it, the key's line and every indented line after
 * it. A file read as text, since a top-level block is all that is taken.
 *
 * @returns The block's lines, or `undefined` when the file has no such key.
 */
function topLevelBlock(text: string, key: string): string[] | undefined {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line === `${key}:` || line.startsWith(`${key}: `));
  if (start === -1) {
    return undefined;
  }
  let first = start;
  while (first > 0 && (lines[first - 1] ?? "").startsWith("#")) {
    first--;
  }
  let end = start + 1;
  while (end < lines.length && /^\s+\S/.test(lines[end] ?? "")) {
    end++;
  }
  return lines.slice(first, end);
}

/** The manifest fields whose packages install with a project. */
const INSTALLED_FIELDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

/**
 * The names of every package installed with the project in `projectDir`:
 * its dependencies of every kind, and theirs (not their development ones),
 * found as Node finds them from the directory that holds each.
 *
 * @returns The names, or `undefined` when the project has no `package.json`.
 */
async function installedPackages(projectDir: string): Promise<Set<string> | undefined> {
  const readManifest = async (dir: string): Promise<Record<string, unknown> | undefined> => {
    const text = await readFile(join(dir, "package.json"), "utf8").catch(() => undefined);
    return text === undefined ? undefined : (JSON.parse(text) as Record<string, unknown>);
  };
  const root = await readManifest(projectDir);
  if (root === undefined) {
    return undefined;
  }
  const names = new Set<string>();
  const visited = new Set<string>();
  const dependencyNames = (manifest: Record<string, unknown>, fields: readonly string[]): string[] =>
    fields.flatMap((field) => {
      const ranges = manifest[field];
      return isRecord(ranges) ? Object.keys(ranges) : [];
    });
  /** The directory a dependency named `name` resolves to from `from`, or `undefined` when it is not installed. */
  const locate = async (name: string, from: string): Promise<string | undefined> => {
    for (let dir = from; ; dir = dirname(dir)) {
      const found = await realpath(join(dir, "node_modules", name)).catch(() => undefined);
      if (found !== undefined) {
        return found;
      }
      if (dir === parse(dir).root) {
        return undefined;
      }
    }
  };
  const visit = async (manifest: Record<string, unknown>, dir: string, fields: readonly string[]): Promise<void> => {
    for (const name of dependencyNames(manifest, fields)) {
      names.add(name);
      const found = await locate(name, dir);
      if (found === undefined || visited.has(found)) {
        continue;
      }
      visited.add(found);
      const own = await readManifest(found);
      if (own !== undefined) {
        await visit(own, found, ["dependencies", "optionalDependencies"]);
      }
    }
  };
  await visit(root, projectDir, INSTALLED_FIELDS);
  return names;
}

/**
 * `block` (an `allowBuilds` block as {@link topLevelBlock} returns it) with
 * only the entries for packages in `installed`, each kept with the indented
 * comment lines just above it.
 */
function keepInstalled(block: readonly string[], installed: ReadonlySet<string>): string[] {
  const start = block.findIndex((line) => !line.startsWith("#"));
  const kept = block.slice(0, start + 1);
  let pending: string[] = [];
  for (const line of block.slice(start + 1)) {
    if (/^\s+#/.test(line)) {
      pending.push(line);
      continue;
    }
    const name = /^\s+['"]?([^'":\s]+)['"]?\s*:/.exec(line)?.[1];
    if (name === undefined || installed.has(name)) {
      kept.push(...pending, line);
    }
    pending = [];
  }
  return kept;
}

/**
 * The `pnpm-workspace.yaml` a member of a workspace needs to install on its
 * own: the {@link INSTALL_SETTINGS} of the workspace file pnpm would find
 * for it (the nearest above it), copied as the workspace writes them, with
 * their comments. Of `allowBuilds`, only the entries for packages the member
 * installs are kept, with the comment lines indented just above each: the
 * workspace's own tools, such as Nx, are no concern of a standalone project.
 * A member with no `package.json` keeps every entry.
 *
 * @param projectDir - The member's directory.
 * @returns The file's text, or `undefined` when no workspace file above it
 * holds any of the settings.
 */
export async function standaloneWorkspaceSettings(projectDir: string): Promise<string | undefined> {
  let dir = dirname(resolve(projectDir));
  for (;;) {
    const text = await readFile(join(dir, WORKSPACE_FILE), "utf8").catch((error: unknown) => {
      if ((error as { code?: unknown }).code === "ENOENT") {
        return undefined;
      }
      throw error;
    });
    if (text !== undefined) {
      const installed = await installedPackages(projectDir);
      const blocks = INSTALL_SETTINGS.flatMap((key) => {
        const block = topLevelBlock(text, key) ?? [];
        // Every install setting so far is `allowBuilds`.
        return installed === undefined ? block : keepInstalled(block, installed);
      });
      return blocks.length === 0 ? undefined : `${blocks.join("\n")}\n`;
    }
    if (dir === parse(dir).root) {
      return undefined;
    }
    dir = dirname(dir);
  }
}

/** A project's files: each file's contents by its path relative to the project, with `/` between segments. */
export type ProjectFiles = ReadonlyMap<string, Buffer>;

/**
 * Every file of a project, leaving out installed dependencies and build
 * output (`node_modules/`, `dist/`), which no copy of a project carries.
 *
 * @param dir - The project's directory.
 */
export async function readProjectFiles(dir: string): Promise<ProjectFiles> {
  const files = new Map<string, Buffer>();
  async function walk(at: string): Promise<void> {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      const rel = relative(dir, path).split(sep).join("/");
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.includes(rel.split("/")[0] ?? "")) {
          await walk(path);
        }
      } else if (entry.isFile()) {
        files.set(rel, await readFile(path));
      }
    }
  }
  await walk(dir);
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
}

/** A JSON file as this workspace writes one: two-space indentation and a closing newline. */
function jsonFile(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

/**
 * A fixture made a standalone project: its files, with `package.json` and
 * `tsconfig.json` made standalone (see {@link standaloneManifest} and
 * {@link standaloneTsconfig}), a `pnpm-workspace.yaml` holding the
 * workspace's install settings (see {@link standaloneWorkspaceSettings}), and
 * every other file as it is.
 *
 * @param fixtureDir - The fixture's directory.
 * @param versions - Each framework package's version, by name.
 */
export async function standaloneProject(fixtureDir: string, versions: ReadonlyMap<string, string>): Promise<ProjectFiles> {
  const files = new Map(await readProjectFiles(fixtureDir));
  const manifest = JSON.parse(await readFile(join(fixtureDir, "package.json"), "utf8")) as Record<string, unknown>;
  files.set("package.json", jsonFile(standaloneManifest(manifest, versions)));
  const tsconfig = JSON.parse(await readFile(join(fixtureDir, "tsconfig.json"), "utf8")) as Record<string, unknown>;
  files.set("tsconfig.json", jsonFile(await standaloneTsconfig(fixtureDir, tsconfig)));
  const settings = await standaloneWorkspaceSettings(fixtureDir);
  if (settings !== undefined) {
    files.set(WORKSPACE_FILE, Buffer.from(settings));
  }
  return files;
}

/**
 * Write a project's files into a directory, making the directories they need.
 *
 * @param dir - Where the project goes.
 * @param files - Its files.
 */
export async function writeProjectFiles(dir: string, files: ProjectFiles): Promise<void> {
  for (const [path, contents] of files) {
    const target = join(dir, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
}

/**
 * The starter as the fixture and this checkout's versions make it: what
 * {@link STARTER_DIR} must hold.
 *
 * @param root - The workspace root.
 */
export async function expectedStarter(root: string): Promise<ProjectFiles> {
  const versions = new Map((await frameworkPackages(root)).map((pkg) => [pkg.name, pkg.version]));
  return standaloneProject(join(root, "fixtures", STARTER_FIXTURE), versions);
}

/**
 * How one project's files differ from another's: one line per file that is
 * missing, extra or different, in path order. Empty when they are the same.
 *
 * @param expected - The files that should be there.
 * @param actual - The files that are there.
 */
export function projectDifferences(expected: ProjectFiles, actual: ProjectFiles): string[] {
  const paths = [...new Set([...expected.keys(), ...actual.keys()])].sort((a, b) => a.localeCompare(b));
  const differences: string[] = [];
  for (const path of paths) {
    const want = expected.get(path);
    const have = actual.get(path);
    if (have === undefined) {
      differences.push(`${path}: missing`);
    } else if (want === undefined) {
      differences.push(`${path}: not made from the fixture`);
    } else if (!want.equals(have)) {
      differences.push(`${path}: differs from what the fixture makes`);
    }
  }
  return differences;
}

/**
 * How deck-kit's starter differs from what the fixture makes. Empty when
 * they are the same. A missing starter directory counts as every file missing.
 *
 * @param root - The workspace root.
 * @throws Error when the starter is there but cannot be read, such as a
 * file in place of its directory or a directory it may not read: that is not
 * a starter that differs, and saying it is would hide the cause.
 */
export async function starterDifferences(root: string): Promise<string[]> {
  const actual = await readProjectFiles(join(root, STARTER_DIR)).catch((error: unknown) => {
    if ((error as { code?: unknown }).code === "ENOENT") {
      return new Map<string, Buffer>();
    }
    throw error;
  });
  return projectDifferences(await expectedStarter(root), actual);
}

/**
 * Write deck-kit's starter from the fixture, replacing whatever was there,
 * so a file the fixture no longer has does not linger.
 *
 * @param root - The workspace root.
 */
export async function writeStarter(root: string): Promise<void> {
  const files = await expectedStarter(root);
  const dir = join(root, STARTER_DIR);
  await rm(dir, { recursive: true, force: true });
  await writeProjectFiles(dir, files);
}
