/**
 * Tests for the fixture scenario runner.
 *
 * The pure parts (allowed-path matching, the diff-in-scope verdict, how a
 * look is compared, scenario validation) are tested directly. The keys
 * check is tested on the real `add-overdue-count` change, loaded into a
 * work copy as the runner loads it: a scenario that states what the change
 * does passes, and each way a scenario can disagree with the deck fails
 * with a message naming the slot and the step. The runner as a whole is
 * tested against tampered copies of the real `add-toggle` scenario: a
 * change that steps outside the allowed paths, and expectations the change
 * does not meet, each fail the one check they concern. The runs need the
 * workspace built first, like every test that resolves a workspace package
 * through `dist`.
 *
 * @see ../../docs/fixtures.md for the scenario format and the four checks.
 */
import { randomUUID } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { CHECK_NAMES, checkDiffInScope, checkKeys, looksAsExpected } from "./checks.ts";
import { loadDeck } from "./load-deck.ts";
import type { LoadedDeck } from "./deck.ts";
import { applyScenarioChange, formatReport, prepareScenarioWorkdir, runScenario, workdirFor } from "./run.ts";
import { isAllowedPath, readScenario } from "./scenario.ts";
import type { ExpectedKey } from "./scenario.ts";
import { applyChange, changedScopePaths, prepareWorkdir } from "./workdir.ts";
import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PATHS = { fixturesDir: join(ROOT, "fixtures"), tempDir: join(ROOT, "temp") };
const ADD_TOGGLE = join(ROOT, "scenarios", "add-toggle");
const ADD_OVERDUE_COUNT = join(ROOT, "scenarios", "add-overdue-count");

describe("isAllowedPath", () => {
  it("allows a file under a directory entry, on a segment boundary", () => {
    expect(isAllowedPath("src/keys/toggle.tsx", ["src/"])).toBe(true);
    expect(isAllowedPath("src/deep/er.ts", ["src/"])).toBe(true);
    expect(isAllowedPath("src-old/toggle.ts", ["src/"])).toBe(false);
    expect(isAllowedPath("src", ["src/"])).toBe(false);
  });

  it("allows exactly the named file for a file entry", () => {
    expect(isAllowedPath("README.md", ["README.md"])).toBe(true);
    expect(isAllowedPath("README.md.bak", ["README.md"])).toBe(false);
    expect(isAllowedPath("docs/README.md", ["README.md"])).toBe(false);
  });
});

describe("checkDiffInScope", () => {
  it("passes when every added, modified and deleted path is allowed", () => {
    const result = checkDiffInScope({ added: ["src/keys/toggle.tsx"], modified: ["src/deck.ts"], deleted: ["test/old.test.ts"] }, ["src/", "test/"]);
    expect(result).toMatchObject({ check: "diff-in-scope", ok: true });
    expect(result.message).toMatch(/^diff-in-scope: 3 file\(s\) changed/);
  });

  it("fails, naming the check and the offending path, when a change steps outside the allowed paths", () => {
    const result = checkDiffInScope({ added: ["src/keys/toggle.tsx"], modified: ["package.json"], deleted: [] }, ["src/", "test/"]);
    expect(result).toMatchObject({ check: "diff-in-scope", ok: false });
    expect(result.message).toMatch(/^diff-in-scope: the change touched "package\.json"/);
  });

  it("treats a deletion outside the allowed paths as out of scope", () => {
    const result = checkDiffInScope({ added: [], modified: [], deleted: ["tsconfig.json"] }, ["src/"]);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('"tsconfig.json"');
  });
});

describe("looksAsExpected", () => {
  const look = { texts: ["3"], color: "#ff3b30", glow: 1, moves: null };

  it("compares only the fields the scenario states", () => {
    expect(looksAsExpected(look, { texts: ["3"] })).toBe(true);
    expect(looksAsExpected(look, { color: "#ff3b30", glow: 1 })).toBe(true);
    expect(looksAsExpected(look, { texts: ["3"], glow: 0 })).toBe(false);
  });

  it("compares texts as the whole list, in order", () => {
    expect(looksAsExpected({ ...look, texts: ["3", "past due"] }, { texts: ["3"] })).toBe(false);
    expect(looksAsExpected({ ...look, texts: ["past due", "3"] }, { texts: ["3", "past due"] })).toBe(false);
  });

  it("matches a blank key only to a blank expectation", () => {
    expect(looksAsExpected(null, null)).toBe(true);
    expect(looksAsExpected(null, { texts: [] })).toBe(false);
    expect(looksAsExpected(look, null)).toBe(false);
  });
});

describe("checkKeys", () => {
  let workdir: string;
  let loaded: LoadedDeck;

  /** The counter as add-overdue-count leaves it: 0, then 1 after a tap. */
  const counter: ExpectedKey = { slot: { row: 0, column: 0 }, events: [{ type: "tap" }], shows: [{ texts: ["0"] }, { texts: ["1"] }], fired: [] };
  /** The overdue key as add-overdue-count's design says: served, failed, served again. */
  const overdue: ExpectedKey = {
    slot: { row: 0, column: 1 },
    events: [
      { type: "serve", source: "task-counts", data: { overdue: 3, dueToday: 5 } },
      { type: "fail", source: "task-counts", message: "OmniFocus is not running" },
      { type: "serve", source: "task-counts", data: { overdue: 2, dueToday: 5 } },
    ],
    shows: [{ texts: ["…"] }, { texts: ["3"] }, { texts: ["3 (stale)"] }, { texts: ["2"] }],
    fired: [],
  };

  beforeAll(async () => {
    const scenario = await readScenario(ADD_OVERDUE_COUNT);
    workdir = workdirFor(PATHS, scenario, `-keys-${String(process.pid)}`);
    await prepareScenarioWorkdir(PATHS, scenario, workdir);
    await applyScenarioChange(scenario, workdir);
    loaded = await loadDeck(workdir, `${workdir}.deck.mjs`);
  }, 60_000);

  afterAll(async () => {
    await rm(workdir, { recursive: true, force: true });
    await rm(`${workdir}.deck.mjs`, { force: true });
  });

  it("passes when every key sits, shows and fires as expected, delivering serves and fails to the named source", async () => {
    expect(await checkKeys(loaded, [counter, overdue])).toEqual({
      check: "keys",
      ok: true,
      message: "keys: 2 key(s) where expected, 6 look(s) as expected, and each fired what it should.",
    });
  });

  it("fails, naming the slot and the step, when a look differs", async () => {
    const wrong: ExpectedKey = { ...overdue, shows: [{ texts: ["…"] }, { texts: ["3"] }, { texts: ["3"] }, { texts: ["2"] }] };
    const result = await checkKeys(loaded, [counter, wrong]);
    expect(result).toMatchObject({ check: "keys", ok: false });
    expect(result.message.startsWith('keys: slot 0,1 after event 2 ({"type":"fail","source":"task-counts","message":"OmniFocus is not running"}) should show {"texts":["3"]} but shows {"texts":["3 (stale)"],')).toBe(true);
  });

  it("fails when the page the deck starts on shows a key the scenario does not expect", async () => {
    const result = await checkKeys(loaded, [counter]);
    expect(result.ok).toBe(false);
    expect(result.message).toBe('keys: the Home page, where the deck starts, should have keys only at 0,0, but also shows a key at 0,1 (["…"]).');
  });

  it("fails when an expected key is blank", async () => {
    const missing: ExpectedKey = { slot: { row: 3, column: 8 }, events: [], shows: [{ texts: ["?"] }], fired: [] };
    const result = await checkKeys(loaded, [counter, overdue, missing]);
    expect(result.message).toBe('keys: slot 3,8 when the deck starts should show {"texts":["?"]} but shows null.');
  });

  it("fails, naming the event, when a serve names a source the project does not define", async () => {
    const unknown: ExpectedKey = { ...overdue, events: [{ type: "serve", source: "tasks", data: {} }], shows: [{ texts: ["…"] }, { texts: ["3"] }] };
    const result = await checkKeys(loaded, [counter, unknown]);
    expect(result.message).toBe('keys: slot 0,1: event 1 ({"type":"serve","source":"tasks","data":{}}) could not be delivered: the project defines no source named "tasks"; it defines "task-counts".');
  });

  it("fails when the key fires other actions than expected", async () => {
    const result = await checkKeys(loaded, [{ ...counter, fired: [{ action: "openForecast" }] }, overdue]);
    expect(result.message).toBe('keys: slot 0,0 should fire [{"action":"openForecast"}] over its events but fired [].');
  });
});

describe("work copies", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "liquideck-workdir-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("applies an overlay, then the removals, and the diff reports added, modified and deleted paths", async () => {
    const fixture = join(dir, "fixture");
    await mkdir(join(fixture, "src"), { recursive: true });
    await mkdir(join(fixture, "node_modules"), { recursive: true });
    await writeFile(join(fixture, "src", "keep.ts"), "keep");
    await writeFile(join(fixture, "src", "old.ts"), "old");
    await writeFile(join(fixture, "README.md"), "before");
    const change = join(dir, "change");
    await mkdir(join(change, "src"), { recursive: true });
    await writeFile(join(change, "src", "new.ts"), "new");
    await writeFile(join(change, "README.md"), "after");

    const workdir = join(dir, "work");
    await prepareWorkdir(fixture, workdir);
    expect(await changedScopePaths(fixture, workdir)).toEqual({ added: [], modified: [], deleted: [] });
    expect((await lstat(join(workdir, "node_modules"))).isDirectory()).toBe(true);

    await applyChange(workdir, change, ["src/old.ts"]);
    expect(await changedScopePaths(fixture, workdir)).toEqual({ added: ["src/new.ts"], modified: ["README.md"], deleted: ["src/old.ts"] });
  });

  it("preserves a top-level dist link and reports only actual changes", async () => {
    const fixture = join(dir, "dist-link-fixture");
    const workdir = join(dir, "dist-link-work");
    const change = join(dir, "dist-link-change");
    await mkdir(join(fixture, "src"), { recursive: true });
    await mkdir(join(change, "src"), { recursive: true });
    await symlink("src", join(fixture, "dist"));
    await writeFile(join(change, "src", "new.ts"), "new");

    await prepareWorkdir(fixture, workdir);
    expect(await changedScopePaths(fixture, workdir)).toEqual({ added: [], modified: [], deleted: [] });
    expect(await readlink(join(workdir, "dist"))).toBe("src");

    await applyChange(workdir, change, []);
    const paths = await changedScopePaths(fixture, workdir);
    expect(paths).toEqual({ added: ["src/new.ts"], modified: [], deleted: [] });
    expect(checkDiffInScope(paths, ["src/"]).ok).toBe(true);

    await symlink("./src", join(change, "dist"));
    await applyChange(workdir, change, []);
    expect(await changedScopePaths(fixture, workdir)).toEqual({ added: ["src/new.ts"], modified: ["dist"], deleted: [] });
  });

  it("keeps a linked fixture install outside scope and gives the work copy its own install directory", async () => {
    const fixture = join(dir, "linked-install-fixture");
    const workdir = join(dir, "linked-install-work");
    const installed = join(dir, "linked-install-packages");
    await mkdir(fixture);
    await mkdir(join(installed, "pkg"), { recursive: true });
    await writeFile(join(installed, "pkg", "index.js"), "installed");
    await symlink(installed, join(fixture, "node_modules"));

    await prepareWorkdir(fixture, workdir);
    expect(await changedScopePaths(fixture, workdir)).toEqual({ added: [], modified: [], deleted: [] });
    expect((await lstat(join(workdir, "node_modules"))).isDirectory()).toBe(true);
    expect(await readFile(join(workdir, "node_modules", "pkg", "index.js"), "utf8")).toBe("installed");
  });

  it("keeps a recorded symbolic link's target relative to the work copy", async () => {
    const changeDir = join(dir, "link-change");
    const workdir = join(dir, "link-work");
    await mkdir(changeDir);
    await mkdir(workdir);
    await writeFile(join(workdir, "target.ts"), "from the work copy");
    await symlink("./target.ts", join(changeDir, "alias.ts"));

    await applyChange(workdir, changeDir, []);

    expect(await readlink(join(workdir, "alias.ts"))).toBe("./target.ts");
  });

  it("applies a recorded symbolic link retarget to a dangling link", async () => {
    const changeDir = join(dir, "retarget-change");
    const workdir = join(dir, "retarget-work");
    await mkdir(changeDir);
    await mkdir(workdir);
    await symlink("old-target", join(workdir, "alias.ts"));
    await symlink("./new-target", join(changeDir, "alias.ts"));

    await applyChange(workdir, changeDir, []);

    expect(await readlink(join(workdir, "alias.ts"))).toBe("./new-target");
  });

  it("applies a recorded symbolic link over a regular file in a nested directory", async () => {
    const changeDir = join(dir, "replace-change");
    const workdir = join(dir, "replace-work");
    await mkdir(join(changeDir, "src"), { recursive: true });
    await mkdir(join(workdir, "src"), { recursive: true });
    await writeFile(join(workdir, "src", "alias.ts"), "old regular file");
    await symlink("./new-target", join(changeDir, "src", "alias.ts"));

    await applyChange(workdir, changeDir, []);

    expect(await readlink(join(workdir, "src", "alias.ts"))).toBe("./new-target");
  });

  it.each([
    { kind: "link", added: ["assets"], deleted: ["assets/icon.svg"] },
    { kind: "directory", added: ["assets/icon.svg"], deleted: ["assets"] },
  ])("replaces assets with a $kind and applies the deletions reported by scope", async ({ kind, added, deleted }) => {
    const local = join(dir, `swap-${kind}-local`);
    const linked = join(dir, `swap-${kind}-linked`);
    const workdir = join(dir, `swap-${kind}-work`);
    const overlay = join(dir, `swap-${kind}-overlay`);
    for (const tree of [local, linked]) {
      await mkdir(join(tree, "shared"), { recursive: true });
      await writeFile(join(tree, "shared", "icon.svg"), "shared icon");
    }
    await mkdir(join(local, "assets"));
    await writeFile(join(local, "assets", "icon.svg"), "local icon");
    await symlink("shared", join(linked, "assets"));

    // The same after-state drives the scope verdict and the recorded overlay.
    const [fixture, after] = kind === "link" ? [local, linked] : [linked, local];
    await cp(join(after, "assets"), join(overlay, "assets"), { recursive: true, verbatimSymlinks: true });
    const changes = await changedScopePaths(fixture, after);
    expect(changes).toEqual({ added, modified: [], deleted });

    await prepareWorkdir(fixture, workdir);
    await applyChange(workdir, overlay, changes.deleted);

    expect(await changedScopePaths(fixture, workdir)).toEqual(changes);
    expect(await changedScopePaths(after, workdir)).toEqual({ added: [], modified: [], deleted: [] });
    expect(await readFile(join(workdir, "shared", "icon.svg"), "utf8")).toBe("shared icon");
  });

  it("preserves non-UTF-8 link target bytes when preparing a work copy", async () => {
    const fixture = join(dir, "byte-target-fixture");
    const workdir = join(dir, "byte-target-work");
    const target = Buffer.from([0x66, 0x80]);
    await mkdir(fixture);
    await symlink(target, join(fixture, "alias"));

    await prepareWorkdir(fixture, workdir);

    expect(await changedScopePaths(fixture, workdir)).toEqual({ added: [], modified: [], deleted: [] });
    expect(await readlink(join(workdir, "alias"), { encoding: "buffer" })).toEqual(target);
  });

  it("preserves non-UTF-8 link target bytes when applying an overlay", async () => {
    const overlay = join(dir, "byte-target-overlay");
    const workdir = join(dir, "byte-target-overlay-work");
    const target = Buffer.from([0x66, 0x81]);
    await mkdir(overlay);
    await mkdir(workdir);
    await symlink(target, join(overlay, "alias"));
    await symlink(Buffer.from([0x66, 0x80]), join(workdir, "alias"));

    await applyChange(workdir, overlay, []);

    expect(await readlink(join(workdir, "alias"), { encoding: "buffer" })).toEqual(target);
    expect(await changedScopePaths(overlay, workdir)).toEqual({ added: [], modified: [], deleted: [] });
  });

  it("refuses a removal through a fixture link and allows removal of the link itself", async () => {
    const changeDir = join(dir, "remove-link-change");
    const workdir = join(dir, "remove-link-work");
    const outside = join(dir, "remove-link-target");
    const outsideFile = join(outside, "keep.ts");
    await mkdir(changeDir);
    await mkdir(join(workdir, "src"), { recursive: true });
    await mkdir(outside);
    await writeFile(outsideFile, "outside the work copy");
    await symlink(outside, join(workdir, "src", "alias"));

    await expect(applyChange(workdir, changeDir, ["src/alias/keep.ts"])).rejects.toThrow(/removal.*symbolic link/);
    expect(await readFile(outsideFile, "utf8")).toBe("outside the work copy");

    await applyChange(workdir, changeDir, ["src/alias"]);
    await expect(lstat(join(workdir, "src", "alias"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(outsideFile, "utf8")).toBe("outside the work copy");
  });

  it.each([
    { what: "a link", before: "Logo", after: "logo" },
    { what: "a directory", before: "Art/logo", after: "art/logo" },
  ])("keeps the new entry when a recorded change only respells $what", async ({ before, after }) => {
    const root = await mkdtemp(join(dir, "respell-"));
    const [fixture, intended, workdir, overlay] = ["fixture", "intended", "work", "overlay"].map((name) => join(root, name)) as [string, string, string, string];
    for (const [tree, path] of [[fixture, before], [intended, after], [overlay, after]] as const) {
      await mkdir(dirname(join(tree, path)), { recursive: true });
      await symlink("icon.svg", join(tree, path));
    }
    const changes = await changedScopePaths(fixture, intended);
    expect(changes).toEqual({ added: [after], modified: [], deleted: [before] });

    await prepareWorkdir(fixture, workdir);
    await applyChange(workdir, overlay, changes.deleted);

    expect(await changedScopePaths(fixture, workdir)).toEqual(changes);
    expect(await readlink(join(workdir, after))).toBe("icon.svg");
  });

  it("never reports a directory respelling as applied under the old spelling", async () => {
    const root = await mkdtemp(join(dir, "respell-output-"));
    const [fixture, intended, workdir, overlay] = ["fixture", "intended", "work", "overlay"].map((name) => join(root, name)) as [string, string, string, string];
    for (const [tree, folder] of [[fixture, "Art"], [intended, "art"], [overlay, "art"]] as const) {
      await mkdir(join(tree, folder), { recursive: true });
      await symlink("icon.svg", join(tree, folder, "logo"));
    }
    // Ignored output keeps the old directory alive after its only entry is removed.
    await mkdir(join(fixture, "Art", "dist"));
    await writeFile(join(fixture, "Art", "dist", "built.js"), "");
    const changes = await changedScopePaths(fixture, intended);

    await prepareWorkdir(fixture, workdir);
    await mkdir(join(workdir, "Art", "dist"), { recursive: true });
    const outcome = await applyChange(workdir, overlay, changes.deleted).then(
      () => "applied",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );

    // A case-sensitive volume can hold both spellings; a case-insensitive one must refuse.
    if (outcome === "applied") {
      expect(await changedScopePaths(fixture, workdir)).toEqual(changes);
    } else {
      expect(outcome).toMatch(/another spelling/);
    }
  });

  it("refuses a differently capitalized install directory in a recorded change", async () => {
    const workdir = join(dir, "install-spelling-work");
    await mkdir(workdir);

    await expect(applyChange(workdir, join(dir, "no-overlay"), ["Node_Modules/pkg/index.js"])).rejects.toThrow(/may not touch node_modules/);
  });

  it("diffs symbolic links by their own paths, stored targets and entry kinds", async () => {
    const fixture = join(dir, "links-fixture");
    const workdir = join(dir, "links-work");
    const outside = join(dir, "link-target-directory");
    await mkdir(outside);
    await writeFile(join(outside, "child"), "outside the project");
    await mkdir(join(fixture, "src"), { recursive: true });
    await writeFile(join(fixture, "src", "target.ts"), "src/target.ts");
    await writeFile(join(fixture, "to-link"), "src/target.ts");
    for (const name of ["stable-link", "retargeted", "to-file"]) {
      await symlink("src/target.ts", join(fixture, name));
    }
    await symlink("missing", join(fixture, "removed"));
    await prepareWorkdir(fixture, workdir);

    // A directory target has children, but the new link is one changed path.
    await symlink(outside, join(workdir, "added"));
    for (const name of ["removed", "retargeted", "to-file", "to-link"]) {
      await rm(join(workdir, name));
    }
    // This spelling resolves to the same file and still changes the link.
    await symlink("./src/target.ts", join(workdir, "retargeted"));
    await symlink("src/target.ts", join(workdir, "to-link"));
    await writeFile(join(workdir, "to-file"), "src/target.ts");

    await mkdir(join(workdir, "empty"));
    for (const ignored of ["node_modules", "dist"]) {
      await mkdir(join(workdir, ignored));
      await symlink(outside, join(workdir, ignored, "ignored-link"));
    }
    expect(await changedScopePaths(fixture, workdir)).toEqual({
      added: ["added"],
      modified: ["retargeted", "to-file", "to-link"],
      deleted: ["removed"],
    });
  });

  /**
   * A fixture with one installed package, `pkg`, and a work copy of it.
   * Regression setup for #94: the copy's `node_modules` used to be one
   * symlink to the fixture's, so anything a run wrote or deleted there
   * reached the fixture's installs.
   */
  async function installedFixture(name: string): Promise<{ fixture: string; workdir: string }> {
    const fixture = join(dir, `${name}-fixture`);
    await mkdir(join(fixture, "src"), { recursive: true });
    await mkdir(join(fixture, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(fixture, "node_modules", "pkg", "index.js"), "installed");
    const workdir = join(dir, `${name}-work`);
    await prepareWorkdir(fixture, workdir);
    return { fixture, workdir };
  }

  it("resolves the fixture's installed packages from the copy (#94)", async () => {
    const { workdir } = await installedFixture("resolve");
    expect(await readFile(join(workdir, "node_modules", "pkg", "index.js"), "utf8")).toBe("installed");
  });

  it("keeps what a run writes into the copy's node_modules, such as a test runner's cache, out of the fixture's (#94)", async () => {
    const { fixture, workdir } = await installedFixture("cache");
    await mkdir(join(workdir, "node_modules", ".vite"), { recursive: true });
    await writeFile(join(workdir, "node_modules", ".vite", "results.json"), "{}");
    expect(await readdir(join(fixture, "node_modules"))).toEqual(["pkg"]);
  });

  it("does not link a cache the fixture already holds, so a later run cannot write through to it (#94)", async () => {
    const fixture = join(dir, "stale-cache-fixture");
    await mkdir(join(fixture, "node_modules", "pkg"), { recursive: true });
    await mkdir(join(fixture, "node_modules", ".vite"), { recursive: true });
    await mkdir(join(fixture, "node_modules", ".bin"), { recursive: true });
    await writeFile(join(fixture, "node_modules", "pkg", "index.js"), "installed");
    await writeFile(join(fixture, "node_modules", ".vite", "old.json"), "{}");
    const workdir = join(dir, "stale-cache-work");
    await prepareWorkdir(fixture, workdir);
    expect((await readdir(join(workdir, "node_modules"))).sort()).toEqual([".bin", "pkg"]);
    await mkdir(join(workdir, "node_modules", ".vite"), { recursive: true });
    await writeFile(join(workdir, "node_modules", ".vite", "results.json"), "{}");
    expect(await readdir(join(fixture, "node_modules", ".vite"))).toEqual(["old.json"]);
  });

  it("refuses a removal inside node_modules and leaves the installed file in place (#94)", async () => {
    const { fixture, workdir } = await installedFixture("remove");
    await expect(applyChange(workdir, join(dir, "no-overlay"), ["node_modules/pkg/index.js"])).rejects.toThrow(/may not touch node_modules/);
    expect(await readFile(join(fixture, "node_modules", "pkg", "index.js"), "utf8")).toBe("installed");
  });

  it("refuses an overlay that carries node_modules files and leaves the fixture's installs as they were (#94)", async () => {
    const { fixture, workdir } = await installedFixture("overlay");
    const change = join(dir, "overlay-change");
    await mkdir(join(change, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(change, "node_modules", "pkg", "index.js"), "tampered");
    await expect(applyChange(workdir, change, [])).rejects.toThrow(/may not touch node_modules/);
    expect(await readFile(join(fixture, "node_modules", "pkg", "index.js"), "utf8")).toBe("installed");
  });
});

describe("readScenario", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "liquideck-scenario-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** A copy of add-toggle's scenario.json with some fields replaced, written beside a change/ directory. */
  async function scenarioWith(overrides: Record<string, unknown>): Promise<string> {
    const scenarioDir = join(dir, `s${String(Math.random()).slice(2)}`);
    await cp(ADD_TOGGLE, scenarioDir, { recursive: true });
    const raw = JSON.parse(await readFile(join(ADD_TOGGLE, "scenario.json"), "utf8")) as Record<string, unknown>;
    await writeFile(join(scenarioDir, "scenario.json"), JSON.stringify({ ...raw, ...overrides }));
    return scenarioDir;
  }

  it("reads the add-toggle scenario", async () => {
    const scenario = await readScenario(ADD_TOGGLE);
    expect(scenario).toMatchObject({ name: "add-toggle", fixture: "counter-only", allowedPaths: ["src/", "test/", "README.md"], remove: [] });
    expect(scenario.keys).toHaveLength(2);
  });

  it("rejects an empty allowedPaths rather than treating it as allow-all", async () => {
    await expect(readScenario(await scenarioWith({ allowedPaths: [] }))).rejects.toThrow(/"allowedPaths" must list at least one path/);
  });

  it("reads a missing fired as nothing fired", async () => {
    const scenario = await readScenario(ADD_TOGGLE);
    expect(scenario.keys.map((key) => key.fired)).toEqual([[], []]);
  });

  it("rejects a key whose looks do not number one more than its events", async () => {
    const keys = [{ slot: { row: 0, column: 0 }, events: [{ type: "tap" }], shows: [{ texts: ["0"] }] }];
    await expect(readScenario(await scenarioWith({ keys }))).rejects.toThrow(/keys\[0\]\.shows needs one look for the start and one per event: 1 event\(s\), so 2 look\(s\)/);
  });

  it("rejects a serve without its data or source, and a fail without its message", async () => {
    const twoLooks = [{ texts: ["0"] }, { texts: ["0"] }];
    const dataless = [{ slot: { row: 0, column: 0 }, events: [{ type: "serve", source: "task-counts" }], shows: twoLooks }];
    await expect(readScenario(await scenarioWith({ keys: dataless }))).rejects.toThrow(/keys\[0\]\.events\[0\] is a serve, so "data" must carry/);
    const nameless = [{ slot: { row: 0, column: 0 }, events: [{ type: "serve", data: {} }], shows: twoLooks }];
    await expect(readScenario(await scenarioWith({ keys: nameless }))).rejects.toThrow(/keys\[0\]\.events\[0\] is a serve, so "source" must name the source/);
    const mute = [{ slot: { row: 0, column: 0 }, events: [{ type: "fail", source: "task-counts" }], shows: twoLooks }];
    await expect(readScenario(await scenarioWith({ keys: mute }))).rejects.toThrow(/keys\[0\]\.events\[0\] is a fail, so "message" must say/);
  });

  it("rejects an event that is not a tap, a hold, a serve or a fail", async () => {
    const keys = [{ slot: { row: 0, column: 0 }, events: [{ type: "data" }], shows: [{ texts: ["0"] }, { texts: ["0"] }] }];
    await expect(readScenario(await scenarioWith({ keys }))).rejects.toThrow(/keys\[0\]\.events\[0\] must be a tap, a hold, a serve or a fail/);
  });

  it("rejects a look that states a field a key's look does not have, or states nothing", async () => {
    const extra = [{ slot: { row: 0, column: 0 }, events: [], shows: [{ text: "0" }] }];
    await expect(readScenario(await scenarioWith({ keys: extra }))).rejects.toThrow(/keys\[0\]\.shows\[0\] states text, which a key's look does not have/);
    const empty = [{ slot: { row: 0, column: 0 }, events: [], shows: [{}] }];
    await expect(readScenario(await scenarioWith({ keys: empty }))).rejects.toThrow(/keys\[0\]\.shows\[0\] must state at least one of texts, color, glow, moves, or be null/);
  });

  it("rejects a look whose colour is not a hex colour, or whose glow is out of range", async () => {
    const named = [{ slot: { row: 0, column: 0 }, events: [], shows: [{ color: "red" }] }];
    await expect(readScenario(await scenarioWith({ keys: named }))).rejects.toThrow(/keys\[0\]\.shows\[0\]\.color must be a hex colour/);
    const bright = [{ slot: { row: 0, column: 0 }, events: [], shows: [{ glow: 2 }] }];
    await expect(readScenario(await scenarioWith({ keys: bright }))).rejects.toThrow(/keys\[0\]\.shows\[0\]\.glow must be a number from 0 to 1/);
  });

  it("rejects the same slot expected twice", async () => {
    const key = { slot: { row: 0, column: 0 }, events: [], shows: [{ texts: ["0"] }] };
    await expect(readScenario(await scenarioWith({ keys: [key, key] }))).rejects.toThrow(/0,0/);
  });

  it("rejects allowedPaths and remove entries that are not clean relative paths", async () => {
    await expect(readScenario(await scenarioWith({ allowedPaths: ["../src/"] }))).rejects.toThrow(/"allowedPaths" entry "\.\.\/src\/"/);
    await expect(readScenario(await scenarioWith({ remove: ["/etc/passwd"] }))).rejects.toThrow(/"remove" entry "\/etc\/passwd"/);
  });
});

describe("runScenario", () => {
  let dir: string;
  const workdirs = new TemporaryDirectories();
  const bundles: string[] = [];

  afterEach(async () => {
    await Promise.all([workdirs.removeAll(), ...bundles.splice(0).map((file) => rm(file, { force: true }))]);
  });

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "liquideck-scenario-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** A tampered copy of add-toggle under a name of its own, so its work copy never collides with the real run. */
  async function tampered(name: string, edit: (raw: Record<string, unknown>) => Record<string, unknown>): Promise<string> {
    const scenarioDir = join(dir, name);
    await cp(ADD_TOGGLE, scenarioDir, { recursive: true });
    const raw = JSON.parse(await readFile(join(ADD_TOGGLE, "scenario.json"), "utf8")) as Record<string, unknown>;
    await writeFile(join(scenarioDir, "scenario.json"), JSON.stringify(edit(raw)));
    return scenarioDir;
  }

  /** Claim the work copy and its adjacent bundle before the runner can write either. */
  async function runOwnedScenario(scenarioDir: string) {
    const suffix = `-${randomUUID()}`;
    const workdir = workdirFor(PATHS, await readScenario(scenarioDir), suffix);
    await mkdir(PATHS.tempDir, { recursive: true });
    await workdirs.reserve(workdir);
    const bundle = `${workdir}.deck.mjs`;
    await writeFile(bundle, "", { flag: "wx" });
    bundles.push(bundle);
    return runScenario(PATHS, scenarioDir, suffix);
  }

  it("lists the four checks in report order", () => {
    expect(CHECK_NAMES).toEqual(["diff-in-scope", "places", "keys", "tests"]);
  });

  it("fails the diff-in-scope check, and only that one, when the recorded change touches a path the scenario does not allow", async () => {
    const report = await runOwnedScenario(await tampered("add-toggle-out-of-scope", (raw) => ({ ...raw, allowedPaths: ["src/", "test/"] })));
    expect(report.ok).toBe(false);
    expect(report.results.map((result) => [result.check, result.ok])).toEqual([
      ["diff-in-scope", false],
      ["places", true],
      ["keys", true],
      ["tests", true],
    ]);
    expect(report.results[0]?.message).toBe('diff-in-scope: the change touched "README.md", outside the allowed paths "src/", "test/".');
    expect(formatReport(report)).toContain("  FAIL  diff-in-scope:");
  }, 60_000);

  it("fails the diff-in-scope check for an added symbolic link outside the allowed paths", async () => {
    const scenarioDir = await tampered("add-toggle-link-out-of-scope", (raw) => raw);
    await symlink("README.md", join(scenarioDir, "change", "readme-link"));
    const report = await runOwnedScenario(scenarioDir);
    expect(report.results.map((result) => [result.check, result.ok])).toEqual([
      ["diff-in-scope", false],
      ["places", true],
      ["keys", true],
      ["tests", true],
    ]);
    expect(report.results[0]?.message).toContain('the change touched "readme-link"');
  }, 60_000);

  it("fails the keys check, and only that one, when the deck does not show what the scenario expects", async () => {
    const report = await runOwnedScenario(
      await tampered("add-toggle-wrong-look", (raw) => {
        const keys = structuredClone(raw["keys"]) as { shows: { texts: string[] }[] }[];
        const toggle = keys[1]?.shows[1];
        if (toggle !== undefined) {
          toggle.texts = ["ON"];
        }
        return { ...raw, keys };
      }),
    );
    expect(report.ok).toBe(false);
    expect(report.results.map((result) => [result.check, result.ok])).toEqual([
      ["diff-in-scope", true],
      ["places", true],
      ["keys", false],
      ["tests", true],
    ]);
    expect(report.results[2]?.message).toMatch(/^keys: slot 0,1 after event 1 \(\{"type":"tap"\}\) should show \{"texts":\["ON"\]\} but shows \{"texts":\["on"\]/);
    expect(formatReport(report)).toContain("  FAIL  keys: slot 0,1");
  }, 60_000);

  it("fails the places check, and only that one, when the change writes an action in src/keys/", async () => {
    const scenarioDir = await tampered("add-toggle-action-in-keys", (raw) => raw);
    await writeFile(
      join(scenarioDir, "change", "src", "keys", "launch.ts"),
      'import { action, defineActions } from "@liquideck/core";\n\nexport const { launch } = defineActions({ launch: action(async () => {}) });\n',
    );
    const report = await runOwnedScenario(scenarioDir);
    expect(report.ok).toBe(false);
    expect(report.results.map((result) => [result.check, result.ok])).toEqual([
      ["diff-in-scope", true],
      ["places", false],
      ["keys", true],
      ["tests", true],
    ]);
    // Actions are the curator's, written beside their source in src/sources/ (deck-kit's the-model, "Actions, and what they expect").
    const instead = "Actions are written beside the source whose data they change, in src/sources/; a key imports the action and returns it from a press.";
    expect(report.results[1]?.message).toBe(
      [
        "places: 2 violation(s):",
        `src/keys/launch.ts:1: imports action from @liquideck/core (made-in-its-place). ${instead}`,
        `src/keys/launch.ts:1: imports defineActions from @liquideck/core (made-in-its-place). ${instead}`,
      ].join("\n"),
    );
    expect(formatReport(report)).toContain("  FAIL  places: 2 violation(s):");
  }, 60_000);

  it("fails the keys check, saying the deck could not be loaded, when the change leaves no deck module", async () => {
    const scenarioDir = await tampered("add-toggle-no-deck", (raw) => ({ ...raw, remove: ["src/deck.ts"] }));
    await rm(join(scenarioDir, "change", "src", "deck.ts"), { force: true });
    const report = await runOwnedScenario(scenarioDir);
    expect(report.results.find((result) => result.check === "keys")).toEqual({
      check: "keys",
      ok: false,
      message: "keys: the deck could not be loaded: the project has no src/deck.ts or src/deck.tsx to default-export its deck.",
    });
  }, 60_000);
});
