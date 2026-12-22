/**
 * Tests for the starter: the project deck-kit's `start-a-project` skill
 * carries for a user's agent to copy, made from `fixtures/counter-only`.
 *
 * What it must be, from the skill and `docs/fixtures.md`:
 *
 * - a project that stands alone: no `workspace:` link and no `extends`
 *   outside it, every framework dependency named `^<version>` by the version
 *   its package declares in this checkout, never by a literal, and the
 *   workspace's install settings (`allowBuilds`) in a `pnpm-workspace.yaml`
 *   of its own, since pnpm reads them nowhere else;
 * - the fixture's files otherwise, unchanged, so it is the start every eval
 *   run makes, and a check that fails when it differs;
 * - copied as it is into an empty folder outside this repository, a project
 *   whose `pnpm install`, `pnpm run check` and `pnpm test` pass, whose
 *   `pnpm run build:deck` packs the deck into a plugin file and installs
 *   nothing, whose `pnpm run dev` serves the deck in the simulator, and where
 *   the integration guide's secrets command resolves from the project itself.
 *
 * The last is tested the way a prepared eval run is (`prepared-run.test.ts`):
 * the framework packed as tarballs, which `overrides` at the top of the
 * project's `pnpm-workspace.yaml` put in place of the registry, since the
 * packages may not be published. Those lines are all the test adds to the
 * starter. Like
 * that test, these need the workspace built and the network for the install.
 * The pack is never opened, so nothing is installed. The simulator runs as
 * `packages/simulator/test/cli.test.ts` runs it, with `--no-secrets` and the
 * browser kept shut; that test proves `--no-secrets` never opens the user's
 * secret store. Here the command pnpm runs shows the option reached it, and
 * nothing asks the simulator for a secret.
 *
 * @see ../../deck-kit/skills/start-a-project/SKILL.md
 * @see ../../docs/fixtures.md, "The fixture format" and "Agent-driven scenarios"
 * @see https://pnpm.io/settings#overrides for the tarballs standing in for the registry.
 * @see https://pnpm.io/settings#allowbuilds for the install scripts a project allows, read only from `pnpm-workspace.yaml`.
 * @see https://www.typescriptlang.org/tsconfig/#extends for how a base's options merge.
 * @see ../../packages/simulator/src/open-preview.ts for `BROWSER=none` keeping the browser shut.
 */
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { packFramework, pnpm, prepareRun, runPaths, toolEnv } from "../evals/run-dir.ts";
import { readAgentScenario } from "../evals/scenario.ts";
import { TemporaryDirectories } from "../vitest/temp-dirs.ts";
import { cleanupScratch } from "./cleanup.ts";
import {
  STARTER_DIR,
  projectDifferences,
  readProjectFiles,
  standaloneManifest,
  standaloneTsconfig,
  standaloneWorkspaceSettings,
  starterDifferences,
  writeStarter,
} from "./starter.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Scratch roots created by the current unit test, owned by that test. */
const scratchDirs: string[] = [];
/** A temporary directory outside the repository. */
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "liquideck-starter-"));
  scratchDirs.push(dir);
  return dir;
}

/** Report retained directories so a failure can be investigated. */
const reportScratch = (message: string): void => { console.error(message); };
/** A value of 1 opts into retaining only failed tests' directories. */
const keepScratch = process.env["LIQUIDECK_KEEP_FAILED_TEST_DIR"] === "1";

afterEach(async ({ task }) => {
  await Promise.all(scratchDirs.splice(0).map((dir) => cleanupScratch(dir, task.result?.state === "fail", keepScratch, reportScratch)));
});

/**
 * Run pnpm in the project, its output without terminal escape codes. CI
 * forces colour, which puts codes inside the lines the tests read (vitest's
 * `Tests  3 passed`), so a match on the output must not depend on whether the
 * run was coloured.
 */
async function pnpmPlain(cwd: string, args: readonly string[]): Promise<{ ok: boolean; output: string }> {
  const result = await pnpm(cwd, args);
  return { ok: result.ok, output: stripVTControlCharacters(result.output) };
}

/**
 * Stop a process group started detached. A group that has already exited,
 * which it may have before its leader's exit is seen, is left alone rather
 * than failing the test (`ESRCH`).
 */
function stopGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGTERM");
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
      throw error;
    }
  }
}

/**
 * Start `pnpm run dev` in the project as the simulator's own test starts the
 * command: with `--no-secrets`, so no secret store is opened, and the
 * browser kept shut. Resolves with the address it serves once it prints
 * one, and a way to stop it and everything it started; rejects at once when
 * the command cannot be started.
 */
async function startDev(cwd: string): Promise<{ origin: string; output: () => string; stop: () => void }> {
  const child = spawn("pnpm", ["run", "dev", "--no-secrets"], { cwd, detached: true, env: { ...toolEnv(), BROWSER: "none", NO_COLOR: "1" } });
  let output = "";
  let failed: Error | undefined;
  child.on("error", (error) => (failed = error));
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  const stop = (): void => {
    if (child.pid !== undefined && child.exitCode === null) {
      stopGroup(child.pid);
    }
  };
  for (let waited = 0; waited < 60_000; waited += 100) {
    if (failed !== undefined) {
      throw new Error(`pnpm run dev could not be started: ${failed.message}`);
    }
    const match = /http:\/\/127\.0\.0\.1:\d+/.exec(stripVTControlCharacters(output));
    if (match !== null) {
      return { origin: match[0], output: () => stripVTControlCharacters(output), stop };
    }
    if (child.exitCode !== null) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  stop();
  throw new Error(`pnpm run dev never printed the address it serves:\n${output}`);
}

/**
 * Every module the simulator's page loads, by URL without its query, found as
 * a browser finds them: from the page's scripts through each served module's
 * static imports.
 */
async function pageModules(origin: string): Promise<string[]> {
  const seen = new Set<string>();
  const imports = (text: string): string[] =>
    [...text.matchAll(/(?:\bfrom\s*|\bimport\s*|\bsrc=)"(\/[^"]+)"/g)].flatMap((match) => match[1] ?? []);
  let next = imports(await (await fetch(origin)).text());
  while (next.length > 0) {
    const fresh = [...new Set(next)].filter((url) => !seen.has(url));
    for (const url of fresh) seen.add(url);
    const bodies = await Promise.all(fresh.map(async (url) => (await fetch(new URL(url, origin))).text()));
    next = bodies.flatMap(imports);
  }
  return [...new Set([...seen].map((url) => url.split("?")[0] ?? url))];
}

/** Put an environment variable back to what it was before a test changed it; `undefined` means it was not set. */
function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, name);
  } else {
    process.env[name] = value;
  }
}

/** A JSON file of the starter, parsed. */
async function starterJson(name: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(ROOT, STARTER_DIR, name), "utf8")) as Record<string, unknown>;
}

describe("the helpers that start and stop pnpm run dev (PR 204 review)", () => {
  it("rejects at once, with the reason, when the command cannot be started", async () => {
    // A child that fails to spawn emits "error" and never exits; with no listener the error was uncaught.
    await expect(startDev(join(await scratch(), "missing"))).rejects.toThrow(/pnpm run dev could not be started: .*ENOENT/);
  }, 10_000);

  it("leaves a process group that has already exited alone", async () => {
    const child = spawn(process.execPath, ["-e", ""], { detached: true });
    await new Promise((resolve) => child.on("exit", resolve));
    const pid = child.pid;
    if (pid === undefined) {
      throw new Error("node started, so it had a pid");
    }
    // The group is gone: killing it raises ESRCH, which stopping ignores.
    expect(() => process.kill(-pid, "SIGTERM")).toThrow(/ESRCH/);
    expect(() => {
      stopGroup(pid);
    }).not.toThrow();
  });
});

describe("standaloneManifest", () => {
  it("names a workspace link by the version declared for it, and keeps every other range as written", () => {
    const manifest = {
      name: "a-deck",
      dependencies: { "@liquideck/core": "workspace:^" },
      devDependencies: { "@liquideck/testing": "workspace:^", vitest: "5.0.5" },
    };
    const versions = new Map([
      ["@liquideck/core", "1.2.3"],
      ["@liquideck/testing", "4.5.6"],
    ]);
    expect(standaloneManifest(manifest, versions)).toEqual({
      name: "a-deck",
      dependencies: { "@liquideck/core": "^1.2.3" },
      devDependencies: { "@liquideck/testing": "^4.5.6", vitest: "5.0.5" },
    });
  });

  it("keeps a workspace link whose package declares no version, rather than inventing one", () => {
    expect(standaloneManifest({ dependencies: { "@liquideck/unknown": "workspace:^" } }, new Map())).toEqual({ dependencies: { "@liquideck/unknown": "workspace:^" } });
  });
});

describe("standaloneTsconfig", () => {
  it("folds a base outside the project in, the project's options over the base's", async () => {
    const dir = await scratch();
    await mkdir(join(dir, "project"));
    await writeFile(join(dir, "base.json"), JSON.stringify({ $schema: "s", compilerOptions: { strict: true, lib: ["es2024"] } }));
    const folded = await standaloneTsconfig(join(dir, "project"), { extends: "../base.json", compilerOptions: { lib: ["es2024", "dom"] }, include: ["src"] });
    expect(folded).toEqual({ $schema: "s", compilerOptions: { strict: true, lib: ["es2024", "dom"] }, include: ["src"] });
  });

  it("keeps an extends that stays inside the project", async () => {
    const tsconfig = { extends: "./tsconfig.base.json", compilerOptions: {} };
    expect(await standaloneTsconfig(await scratch(), tsconfig)).toBe(tsconfig);
  });
});

describe("standaloneWorkspaceSettings", () => {
  it("carries the install settings of the nearest workspace file above the project, comment and all, and nothing else of it", async () => {
    const root = await scratch();
    await mkdir(join(root, "fixtures", "a-deck"), { recursive: true });
    await writeFile(
      join(root, "pnpm-workspace.yaml"),
      ["packages:", "  - fixtures/*", "minimumReleaseAgeExclude:", "  - eslint@10.14.0", "# Why esbuild's script is not run.", "allowBuilds:", "  esbuild: false", "  sharp: true", "catalog:", "  vitest: 5.0.5", ""].join("\n"),
    );
    expect(await standaloneWorkspaceSettings(join(root, "fixtures", "a-deck"))).toBe("# Why esbuild's script is not run.\nallowBuilds:\n  esbuild: false\n  sharp: true\n");
  });

  it("keeps only the allowBuilds entries for packages the project installs, directly or not, each with its own comment", async () => {
    const root = await scratch();
    const project = join(root, "fixtures", "a-deck");
    await mkdir(join(project, "node_modules"), { recursive: true });
    await writeFile(join(project, "package.json"), JSON.stringify({ name: "a-deck", devDependencies: { tool: "1.0.0" } }));
    // `tool` is installed beside the project and depends on `esbuild`, installed at the root as pnpm hoists it.
    await mkdir(join(project, "node_modules", "tool"), { recursive: true });
    await writeFile(join(project, "node_modules", "tool", "package.json"), JSON.stringify({ name: "tool", dependencies: { esbuild: "1.0.0" }, devDependencies: { sharp: "1.0.0" } }));
    await mkdir(join(root, "node_modules", "esbuild"), { recursive: true });
    await writeFile(join(root, "node_modules", "esbuild", "package.json"), JSON.stringify({ name: "esbuild" }));
    await writeFile(
      join(root, "pnpm-workspace.yaml"),
      ["packages:", "  - fixtures/*", "# Why esbuild's script is not run.", "allowBuilds:", "  esbuild: false", "  # Why the workspace's own tool is not run.", "  nx: false", "  sharp: true", ""].join("\n"),
    );
    expect(await standaloneWorkspaceSettings(project)).toBe("# Why esbuild's script is not run.\nallowBuilds:\n  esbuild: false\n");
  });

  it("carries nothing when the workspace sets no install setting", async () => {
    const root = await scratch();
    await mkdir(join(root, "fixtures", "a-deck"), { recursive: true });
    await writeFile(join(root, "pnpm-workspace.yaml"), "packages:\n  - fixtures/*\n");
    expect(await standaloneWorkspaceSettings(join(root, "fixtures", "a-deck"))).toBeUndefined();
  });
});

describe("projectDifferences", () => {
  it("names each file missing, extra or different, in path order, and nothing for the same files", () => {
    const expected = new Map([
      ["a.ts", Buffer.from("a")],
      ["b.ts", Buffer.from("b")],
      ["c.ts", Buffer.from("c")],
    ]);
    const actual = new Map([
      ["b.ts", Buffer.from("B")],
      ["c.ts", Buffer.from("c")],
      ["d.ts", Buffer.from("d")],
    ]);
    expect(projectDifferences(expected, actual)).toEqual(["a.ts: missing", "b.ts: differs from what the fixture makes", "d.ts: not made from the fixture"]);
    expect(projectDifferences(expected, new Map(expected))).toEqual([]);
  });
});

describe("the starter deck-kit carries", () => {
  it("gives an installed deck a push command alongside the first-install pack command", async () => {
    const manifest = await starterJson("package.json");
    expect(manifest["scripts"]).toMatchObject({
      "build:deck": "liquideck-plugin pack src/deck.ts",
      "push:deck": "liquideck-plugin push src/deck.ts",
    });
  });

  it("names every framework dependency by the version its package declares, and links nothing in the workspace", async () => {
    const manifest = await starterJson("package.json");
    const ranges = { ...(manifest["dependencies"] as Record<string, string>), ...(manifest["devDependencies"] as Record<string, string>) };
    const framework = Object.keys(ranges).filter((name) => name.startsWith("@liquideck/"));
    expect(framework.sort()).toEqual(["@liquideck/core", "@liquideck/plugin", "@liquideck/secrets", "@liquideck/simulator", "@liquideck/testing"]);
    for (const name of framework) {
      const declared = JSON.parse(await readFile(join(ROOT, "packages", name.replace("@liquideck/", ""), "package.json"), "utf8")) as { version: string };
      expect(ranges[name], name).toBe(`^${declared.version}`);
    }
    expect(Object.values(ranges).filter((range) => range.startsWith("workspace:"))).toEqual([]);
  });

  it("holds the workspace's base options itself and draws in JSX", async () => {
    const tsconfig = await starterJson("tsconfig.json");
    expect(tsconfig["extends"]).toBeUndefined();
    const base = JSON.parse(await readFile(join(ROOT, "tsconfig.base.json"), "utf8")) as { compilerOptions: Record<string, unknown> };
    const options = tsconfig["compilerOptions"] as Record<string, unknown>;
    // Every strictness option of the base reaches the user's project.
    for (const option of ["strict", "exactOptionalPropertyTypes", "noUncheckedIndexedAccess", "verbatimModuleSyntax"]) {
      expect(options[option], option).toBe(base.compilerOptions[option]);
    }
    // docs/fixtures.md, "The fixture format": a file that draws ends in .tsx.
    expect(options["jsx"]).toBe("react-jsx");
    expect(options["jsxImportSource"]).toBe("@liquideck/core");
  });

  it("allows the builds the workspace allows its members, in a pnpm-workspace.yaml of its own, and claims no packages", async () => {
    // Without it pnpm refuses esbuild's install script, which the simulator and the pack bring in, and the install fails.
    const settings = await readFile(join(ROOT, STARTER_DIR, "pnpm-workspace.yaml"), "utf8");
    expect(settings).toMatch(/^allowBuilds:\n {2}esbuild: false$/m);
    expect(settings).not.toMatch(/^packages:/m);
  });

  it("is what the fixture makes, so the check is green", async () => {
    expect(await starterDifferences(ROOT)).toEqual([]);
  });
});

describe("the starter check and its fix", () => {
  /** A workspace root holding just what the starter is made from: the packages' manifests, the base tsconfig and the fixture. */
  async function miniature(): Promise<string> {
    const root = await scratch();
    for (const pkg of ["core", "plugin", "secrets", "simulator", "testing"]) {
      await mkdir(join(root, "packages", pkg), { recursive: true });
      await writeFile(join(root, "packages", pkg, "package.json"), JSON.stringify({ name: `@liquideck/${pkg}`, version: "7.0.0" }));
    }
    await mkdir(join(root, "packages", "private-tool"), { recursive: true });
    await writeFile(join(root, "packages", "private-tool", "package.json"), JSON.stringify({ name: "@liquideck/private-tool", version: "9.0.0", private: true }));
    await cp(join(ROOT, "tsconfig.base.json"), join(root, "tsconfig.base.json"));
    await cp(join(ROOT, "pnpm-workspace.yaml"), join(root, "pnpm-workspace.yaml"));
    await cp(join(ROOT, "fixtures", "counter-only"), join(root, "fixtures", "counter-only"), { recursive: true, filter: (source) => !source.includes("node_modules") });
    return root;
  }

  it("fails when there is no starter, and the fix writes one the check accepts", async () => {
    const root = await miniature();
    expect(await starterDifferences(root)).toContain("package.json: missing");
    await writeStarter(root);
    expect(await starterDifferences(root)).toEqual([]);
    const manifest = JSON.parse(await readFile(join(root, STARTER_DIR, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(manifest.dependencies["@liquideck/core"]).toBe("^7.0.0");
  });

  // Regression: every error reading the starter was taken for "no starter", so a starter that could not be read was reported as missing files.
  it("reports a starter it cannot read as the error it is, not as missing files", async () => {
    const root = await miniature();
    await mkdir(join(root, STARTER_DIR, ".."), { recursive: true });
    await writeFile(join(root, STARTER_DIR), "not a directory\n");
    await expect(starterDifferences(root)).rejects.toThrow(/ENOTDIR/);
  });

  it("fails when the fixture changes and the starter does not", async () => {
    const root = await miniature();
    await writeStarter(root);
    await writeFile(join(root, "fixtures", "counter-only", "src", "keys", "counter.tsx"), "export {};\n");
    expect(await starterDifferences(root)).toEqual(["src/keys/counter.tsx: differs from what the fixture makes"]);
  });

  it("fails when a released version moves and the starter still names the old one", async () => {
    const root = await miniature();
    await writeStarter(root);
    await writeFile(join(root, "packages", "core", "package.json"), JSON.stringify({ name: "@liquideck/core", version: "7.1.0" }));
    expect(await starterDifferences(root)).toEqual(["package.json: differs from what the fixture makes"]);
  });

  it("fails on a file written into the starter by hand, and the fix removes it", async () => {
    const root = await miniature();
    await writeStarter(root);
    await writeFile(join(root, STARTER_DIR, "src", "keys", "extra.tsx"), "export {};\n");
    expect(await starterDifferences(root)).toEqual(["src/keys/extra.tsx: not made from the fixture"]);
    await writeStarter(root);
    expect(await starterDifferences(root)).toEqual([]);
  });
});

describe("a project started from the starter, outside this repository", () => {
  let project: string;
  let installed: { ok: boolean; output: string };
  let checked: { ok: boolean; output: string };
  let tested: { ok: boolean; output: string };
  let packed: { ok: boolean; output: string };
  let evalProject: string;
  let realHome: string | undefined;
  let realCorepackPrompt: string | undefined;
  let dir: string | undefined;
  let failed = false;
  const sessionTemp = new TemporaryDirectories();
  let sessionTempPath: string | undefined;

  afterEach(({ task }) => { failed ||= task.result?.state === "fail"; });

  beforeAll(async () => {
    realHome = process.env["HOME"];
    realCorepackPrompt = process.env["COREPACK_ENABLE_DOWNLOAD_PROMPT"];
    try {
      dir = await mkdtemp(join(tmpdir(), "liquideck-starter-"));
      // The commands below, and the simulator's worker that `pnpm run dev` starts, inherit the test process's environment through `toolEnv()`. An absolute temporary HOME keeps any change to the code under test from reading or writing the real home's kept data and secrets.
      const home = join(dir, "home");
      await mkdir(home);
      process.env["HOME"] = home;
      // pnpm here is a corepack shim, which keeps its downloads under HOME: in an empty home it would stop to ask before fetching pnpm.
      process.env["COREPACK_ENABLE_DOWNLOAD_PROMPT"] = "0";
      const framework = await packFramework(ROOT, join(dir, "framework"));
      // What the skill says: copy the starter in, as it is, then install.
      project = join(dir, "project");
      await cp(join(ROOT, STARTER_DIR), project, { recursive: true });
      const overrides = [...framework.values()].map((pkg) => `  '${pkg.name}': file:../framework/${pkg.tarball}`).join("\n");
      const own = await readFile(join(project, "pnpm-workspace.yaml"), "utf8");
      await writeFile(join(project, "pnpm-workspace.yaml"), `overrides:\n${overrides}\n${own}`);
      installed = await pnpmPlain(project, ["install"]);
      checked = await pnpmPlain(project, ["run", "check"]);
      tested = await pnpmPlain(project, ["test"]);
      packed = await pnpmPlain(project, ["run", "build:deck"]);

      const scenario = await readAgentScenario(join(ROOT, "scenarios", "omnifocus-counts"));
      const run = join(dir, "run");
      const sessionRoot = runPaths(run).agentTmp;
      await sessionTemp.reserve(sessionRoot);
      sessionTempPath = sessionRoot;
      evalProject = (await prepareRun(ROOT, scenario, run)).project;
    } catch (error) {
      failed = true;
      throw error;
    }
  }, 300_000);

  afterAll(async () => {
    restoreEnv("HOME", realHome);
    restoreEnv("COREPACK_ENABLE_DOWNLOAD_PROMPT", realCorepackPrompt);
    if (dir !== undefined) {
      await cleanupScratch(dir, failed, keepScratch, reportScratch);
    }
    if (failed && keepScratch && sessionTempPath !== undefined) {
      reportScratch(`Kept failed test directory: ${sessionTempPath}`);
    } else {
      await sessionTemp.removeAll();
    }
  });

  it("runs its commands under a temporary HOME, never the real one (issue 324)", () => {
    expect(process.env["HOME"]).not.toBe(realHome);
    expect(process.env["HOME"]).toMatch(/^\/.+\/home$/);
    expect(toolEnv()["HOME"]).toBe(process.env["HOME"]);
  });

  it("installs", () => {
    expect(installed.output).not.toMatch(/ERR_PNPM/);
    expect(installed.ok).toBe(true);
  });

  it("resolves the integration guide's secrets command from the starter project", async () => {
    const guide = await readFile(join(ROOT, "deck-kit", "integrations", "README.md"), "utf8");
    const command = /`pbpaste\s+\|\s+pnpm\s+exec\s+([\w-]+)\s+set\s+mactsApiKey`/.exec(guide)?.[1];
    if (command === undefined) {
      throw new Error("The integration guide has no pnpm exec command for storing mactsApiKey.");
    }

    // Help reaches the usage handler without reading standard input or opening the store.
    const usage = await pnpmPlain(project, ["exec", command, "--help"]);
    expect(usage.output).toContain(`Usage: pbpaste | ${command} set <name>`);
    // The install must expose a local shim even if the same command is on the test runner's PATH.
    expect((await stat(join(project, "node_modules", ".bin", command))).isFile()).toBe(true);
  });

  it("passes pnpm run check: its types, its places and its tests", () => {
    expect(checked.output).not.toMatch(/error TS|ERR_PNPM/);
    expect(checked.output).toMatch(/places: every module under src\/ is in its place/);
    expect(checked.ok).toBe(true);
  });

  it("passes pnpm test", () => {
    expect(tested.output).toMatch(/Tests\s+3 passed/);
    expect(tested.ok).toBe(true);
  });

  it("packs the deck into a plugin file with pnpm run build:deck, and only prints how to install it", async () => {
    expect(packed.output).not.toMatch(/ERR_PNPM/);
    expect(packed.ok).toBe(true);
    const plugin = /^Plugin:\s+(\S+)$/m.exec(packed.output)?.[1];
    // liquideck-plugin pack writes into dist/ by default, and installing is the user's `open`, which nothing here runs.
    if (plugin === undefined) {
      throw new Error(`pnpm run build:deck printed no plugin:\n${packed.output}`);
    }
    // The command prints the real path; the temporary directory may be reached through a link (macOS's /var).
    expect(await realpath(dirname(plugin))).toBe(await realpath(join(project, "dist")));
    expect(plugin).toMatch(/\.streamDeckPlugin$/);
    expect((await stat(plugin)).size).toBeGreaterThan(0);
    expect(packed.output).toMatch(/open ".+\.streamDeckPlugin"/);
  });

  it("serves the deck in the simulator with pnpm run dev", async () => {
    const dev = await startDev(project);
    try {
      const page = await fetch(dev.origin);
      expect(page.status).toBe(200);
      expect(page.headers.get("content-type")).toMatch(/text\/html/);
      // pnpm passes the option on to the script's command, so the simulator runs with no secret store.
      expect(dev.output()).toMatch(/liquideck-simulator src\/deck\.ts "?--no-secrets"?/);

      // This is the project's first dev run, so Vite's cache is empty. The deck and the page must get one copy of core: with two, the page refuses the deck as not made by defineDeck.
      const modules = await pageModules(dev.origin);
      expect(modules.some((url) => url.endsWith("/src/deck.ts"))).toBe(true);
      expect(modules.filter((url) => /@liquideck[/_]core(?:\/dist\/index)?\.js$/.test(url))).toHaveLength(1);
    } finally {
      dev.stop();
    }
  }, 90_000);

  it("is where an eval run of the starter's fixture starts: the prepared project is the starter and what the eval adds", async () => {
    const starter = await readProjectFiles(join(ROOT, STARTER_DIR));
    const prepared = new Map(await readProjectFiles(evalProject));
    // The eval adds the lockfile of its install, and its tarballs in place of the registry above the starter's own settings; no instruction file of its own, which would tell the agent it is measured.
    expect(prepared.has("CLAUDE.md")).toBe(false);
    expect(prepared.delete("pnpm-lock.yaml")).toBe(true);
    const own = starter.get("pnpm-workspace.yaml")?.toString("utf8") ?? "";
    const workspace = prepared.get("pnpm-workspace.yaml")?.toString("utf8") ?? "";
    expect(own).toContain("allowBuilds:");
    expect(workspace).toMatch(/^(#.*\n)*overrides:\n/);
    expect(workspace.endsWith(own)).toBe(true);
    prepared.set("pnpm-workspace.yaml", Buffer.from(own));
    expect(projectDifferences(starter, prepared)).toEqual([]);
  });
});
