/**
 * The plugin's kept-data files and their hand-over between a push's two
 * builds. Expectations come from `docs/research/kept-sources.md` §3: the
 * folder `~/.local/state/liquideck-kept/<profile name>/`, with exact profile names
 * escaped to distinguish case and punctuation; one `<name>.json` per kept source, replaced
 * whole by a same-folder rename, with each capital letter in the name written
 * as `_` and the letter in lower case, so names that differ only by case keep
 * separate files on a volume that ignores case; one holder at a time, the committed build,
 * whose successor reads only after the predecessor's writes have stopped.
 * The guide that documents the storage location gives the same path, and
 * says a renamed profile starts from `initial`.
 *
 * @see ../../../../docs/research/kept-sources.md
 * @see ../../../../docs/kept-sources.md
 */
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readFile, rename, rm, writeFile, chmod, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defineDeck, defineUndo, liveWorld, mountDeck, noSecrets, page, STREAM_DECK_PLUS_XL } from "@liquideck/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RELEASED, keptFileStem, keptFiles, keptFolder } from "../../src/live/kept-files.js";
import { userHome } from "../../src/live/user-home.js";

const cleanup: string[] = [];
afterEach(async () => {
  vi.mocked(open).mockReset();
  vi.mocked(rename).mockReset();
  for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true });
});

vi.mock("node:fs/promises", async importOriginal => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return { ...real, open: vi.fn(real.open), rename: vi.fn(real.rename) };
});

/** Protected replacements use the same ownership barrier and a separate file name. */
it("publishes an undo into a new profile and refuses durable writes after release", async () => {
  const home = dirname(await folder());
  const profileName = "kept-deck";
  const directory = keptFolder(home, profileName);
  const files = keptFiles(directory, { home, profileName });
  const record = '{"pending":{"id":"one"}}';
  const publish = files.storage.writeDurably?.("light.undo", record, undefined);
  expect(publish).toBeDefined();
  expect(await readdir(home)).toEqual([]);
  files.hold(true);
  await publish;
  expect(await files.storage.read("light.undo")).toBe(record);
  await expect(files.storage.writeDurably?.("light.undo", '{}', undefined)).rejects.toThrow(/changed/);
  await expect(files.storage.write("light.undo", '{}')).rejects.toThrow(/protected/);
  await files.storage.write("light", '{}');
  expect((await readdir(directory)).sort()).toEqual(["light.json", "light.undo.json"]);
  await files.release();
  const clear = files.storage.writeDurably?.("light.undo", '{}', record);
  await expect(clear).rejects.toThrow(RELEASED);
  expect(await files.storage.read("light.undo")).toBe(record);
});

it("refuses a protected write while an outgoing completion is still able to publish", async () => {
  const directory = await folder();
  const outgoing = keptFiles(directory);
  const incoming = keptFiles(directory);
  const paused = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  const { rename: actualRename } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const name = "light.undo";
  const old = '{"pending":{"id":"old"}}';
  outgoing.hold(true);
  await outgoing.storage.writeDurably?.(name, old, undefined);
  vi.mocked(rename).mockImplementationOnce(async (from, to) => {
    paused.resolve(undefined);
    await resume.promise;
    await actualRename(from, to);
  });
  const completion = outgoing.storage.writeDurably?.(name, '{}', old);
  await paused.promise;
  const release = outgoing.release();
  try {
    incoming.hold(false);
    await expect(incoming.storage.writeDurably?.(name, '{}', old)).rejects.toThrow(/previous.*writer/i);
    expect(await readFile(join(directory, name + ".json"), "utf8")).toBe(old);
    await incoming.storage.write("ordinary", '{}');
    expect(await incoming.storage.read("ordinary")).toBe('{}');
  } finally {
    resume.resolve(undefined);
    await Promise.all([completion, release, incoming.release()]);
  }
});

it.each(["file", "directory"])("grants no start permission when the %s flush fails", async phase => {
  const directory = await folder();
  const files = keptFiles(directory);
  files.hold(true);
  const { open: actualOpen } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    const handle = await actualOpen(path, flags, mode);
    if (phase === "file" ? flags === "wx" : path === directory) {
      vi.spyOn(handle, "sync").mockRejectedValueOnce(new Error("injected flush failure"));
    }
    return handle;
  });
  const start = vi.fn();
  const slot = defineUndo({ name: "light", shape: {}, start, undo: () => undefined });
  const at = new Date("2026-11-02T12:00:00Z");
  const deck = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], undos: [slot] });
  const running = mountDeck(deck, { at, world: liveWorld({ secrets: noSecrets, kept: files.storage }), log: () => undefined });
  try {
    running.perform(slot.start({}, at));
    await expect.poll(() => running.read(slot.source)).toMatchObject({ stale: true, expected: false });
    expect(start).not.toHaveBeenCalled();
    const visible = await files.storage.read("light.undo");
    expect(visible !== undefined).toBe(phase === "directory");
  } finally { running.stop(); await files.release(); }
});

/** An empty temporary folder standing in for a profile's kept-data folder. */
async function folder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kept-files-"));
  cleanup.push(root);
  return join(root, "kept-deck");
}

/** Whether a promise has settled after the current turn's I/O has had a chance to run. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => { done = true; }, () => { done = true; });
  await new Promise((resolve) => setTimeout(resolve, 50));
  return done;
}

describe("keptFolder", () => {
  it("is ~/.local/state/liquideck-kept/<profile name>", () => {
    expect(keptFolder("/Users/someone", "my-deck")).toBe("/Users/someone/.local/state/liquideck-kept/my-deck");
  });

  it.each(["my-deck", "a.b_c (d)-1", "liquideck", "...", "0", "_"])("preserves the ordinary lowercase name %j exactly", name => {
    expect(keptFolder("/unused", name)).toBe(join("/unused/.local/state/liquideck-kept", name));
  });

  it("escapes the exact name into a separate namespace from old folders", () => {
    expect(keptFolder("/Users/someone", "@scope/deck")).toBe("/Users/someone/.local/state/liquideck-kept/~_0040scope_002fdeck");
    expect(keptFolder("/Users/someone", "")).toBe("/Users/someone/.local/state/liquideck-kept/~");
  });

  it("never leaves the liquideck folder for a name of . or ..", () => {
    expect(keptFolder("/Users/someone", "..")).toBe("/Users/someone/.local/state/liquideck-kept/~_002e_002e");
    expect(keptFolder("/Users/someone", ".")).toBe("/Users/someone/.local/state/liquideck-kept/~_002e");
  });

  it("distinguishes punctuation, case, whitespace, Unicode normalization and UTF-16 code units on case-insensitive volumes", () => {
    const names = ["@team/a-b", "@team-a/b", "deck", "Deck", "DECK", "_0044eck", "", " ", ".", "..", "liquideck", "é", "e\u0301", "\ud800", "\ufffd", "~deck", "a/b", "a\\b"];
    const folders = names.map(name => keptFolder("/unused", name).toLowerCase());
    expect(new Set(folders).size).toBe(names.length);
  });

  it("keeps deck and Deck separate even when folder names are compared without case", () => {
    expect(keptFolder("/unused", "deck")).toBe("/unused/.local/state/liquideck-kept/deck");
    expect(keptFolder("/unused", "Deck").toLowerCase()).not.toBe(keptFolder("/unused", "deck").toLowerCase());
  });

  it("assigns a separate case-insensitive folder to each generated exact name", () => {
    const atoms = ["a", "A", "z", "Z", "0", " ", ".", "_", "-", "(", ")", "~", "/", "\\", "é", "e\u0301", "😀", "\ud800", "\ufffd"];
    const names = new Set(["", ".", "..", "liquideck", "@team/a-b", "@team-a/b"]);
    for (const first of atoms) {
      for (const second of atoms) {
        for (const third of atoms) names.add(first + second + third);
      }
    }
    const folders = [...names].map(name => keptFolder("/unused", name).toLowerCase());
    expect(new Set(folders).size).toBe(names.size);
  });

  it("is the path the guide documents, which says a renamed profile starts from initial", () => {
    const guide = readFileSync(new URL("../../../../docs/kept-sources.md", import.meta.url), "utf8");
    expect(guide).toContain("~/.local/state/liquideck-kept/<profile name>/<file name>.json");
    // Compared with its line breaks as spaces, so the guide may be wrapped anew.
    expect(guide.replaceAll(/\s+/g, " ")).toContain("**The folder is keyed by the profile name.** A renamed profile is a new folder: every kept source starts from its `initial` there");
  });
});

describe("the guide's quoted refusal", () => {
  it("is the exact message the store logs when HOME is empty (a stale quote shows users a line they never see)", () => {
    const guide = readFileSync(new URL("../../../../docs/kept-sources.md", import.meta.url), "utf8").replaceAll(/\s+/g, " ");
    let message = "";
    try { userHome({ HOME: "" }); } catch (error) { message = (error as Error).message; }
    expect(message).toContain("HOME is empty");
    expect(guide).toContain(message);
  });
});

describe("keptFiles with no folder", () => {
  it("refuses every read and write with the reason, and keeps nothing", async () => {
    const why = new Error("The user's home folder cannot be found: HOME is empty.");
    const files = keptFiles(why);
    files.hold(true);
    await expect(files.storage.read("count")).rejects.toThrow(why.message);
    await expect(files.storage.write("count", '{"n":1}')).rejects.toThrow(why.message);
    await files.release();
  });

  it("can hold and release when the profile name makes its folder too long", async () => {
    const home = dirname(await folder());
    const profileName = "/".repeat(60);
    let refusal: unknown;
    try {
      keptFolder(home, profileName);
    } catch (error) {
      refusal = error;
    }
    if (!(refusal instanceof Error)) {
      throw new Error("Expected keptFolder to refuse the over-long profile name.");
    }
    const files = keptFiles(refusal, { home, profileName });

    expect(() => {
      files.hold(true);
    }).not.toThrow();
    await expect(files.storage.read("count")).rejects.toThrow("255 bytes");
    await expect(files.storage.write("count", '{"n":1}')).rejects.toThrow("255 bytes");
    await expect(files.release()).resolves.toBeUndefined();
  });
});

it("permits read retries while waiting or holding and withdraws them after release", async () => {
  const files = keptFiles(await folder());
  expect(files.storage.canRetryRead?.()).toBe(true);
  files.hold(true);
  expect(files.storage.canRetryRead?.()).toBe(true);
  await files.release();
  expect(files.storage.canRetryRead?.()).toBe(false);
});

/** Read a file name back into the kept-data name, by the rule the guide states: `__` is `_`, and `_` before a letter is that letter as a capital. */
function nameOf(stem: string): string {
  return stem.replace(/_(_|[a-z])/g, (_match, next: string) => (next === "_" ? "_" : next.toUpperCase()));
}

describe("keptFileStem", () => {
  const longest = `Z${"aB3".repeat(21)}`;
  it.each<[string, string]>([
    ["focus", "focus"],
    ["Focus", "_focus"],
    ["FOCUS", "_f_o_c_u_s"],
    ["lightsTimer", "lights_timer"],
    ["a1B2", "a1_b2"],
    ["count.set-aside", "count.set-aside"],
    ["Count.set-aside", "_count.set-aside"],
    // Names with the escape character in them; no kept source's name has one, but the rule still keeps them apart.
    ["_", "__"],
    ["_a", "__a"],
    ["a_b", "a__b"],
    ["a__B", "a_____b"],
    [longest, `_z${"a_b3".repeat(21)}`],
  ])("keeps %j as %j, which reads back as the same name", (name, stem) => {
    expect(keptFileStem(name)).toBe(stem);
    expect(nameOf(stem)).toBe(name);
  });

  it("gives every name in the table its own file name, even compared ignoring case", () => {
    const names = ["focus", "Focus", "FOCUS", "fOcus", "_focus", "a", "A", "_a", "__a", "a_b", "aB", "a_B", "count.set-aside", "Count.set-aside", longest, longest.toLowerCase()];
    const stems = names.map((name) => keptFileStem(name).toLowerCase());
    expect(new Set(stems).size).toBe(names.length);
  });

  it("fits the longest legal name's every file, a save's temporary one included, in one file name of 255 bytes", () => {
    expect(longest).toHaveLength(64);
    const temporary = `${keptFileStem(`${longest}.set-aside`)}.json.${"0".repeat(36)}.tmp`;
    expect(Buffer.byteLength(temporary)).toBeLessThanOrEqual(255);
  });
});

describe("keptFiles", () => {
  it("reads nothing for a name never kept", async () => {
    const files = keptFiles(await folder());
    files.hold(true);
    expect(await files.storage.read("count")).toBeUndefined();
  });

  it("keeps each name in <name>.json, making the folder at the first save and leaving no temporary file", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold(true);
    await files.storage.write("count", '{"n":1}');
    await files.storage.write("count", '{"n":2}');
    expect(await readFile(join(path, "count.json"), "utf8")).toBe('{"n":2}');
    expect(await files.storage.read("count")).toBe('{"n":2}');
    expect(await readdir(path)).toEqual(["count.json"]);
  });

  it("keeps two names that differ only by case in two files that differ in more than case, each with its own data", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold(true);
    await files.storage.write("focus", '{"n":1}');
    await files.storage.write("Focus", '{"label":"hello"}');
    await files.storage.write("Focus.set-aside", '{"old":true}');
    const names = await readdir(path);
    // A volume that ignores case sees these names lower-cased: still three files.
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(3);
    expect(names.sort()).toEqual(["_focus.json", "_focus.set-aside.json", "focus.json"]);
    expect(await files.storage.read("focus")).toBe('{"n":1}');
    expect(await files.storage.read("Focus")).toBe('{"label":"hello"}');
  });

  it("keeps a name with capitals in the file the guide names for it", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold(true);
    await files.storage.write("lightsTimer", '{"on":true}');
    expect(await readFile(join(path, "lights_timer.json"), "utf8")).toBe('{"on":true}');
  });

  it("keeps a set-aside name beside it as <name>.set-aside.json", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold(true);
    await files.storage.write("count.set-aside", '{"n":"three"}');
    expect(await readFile(join(path, "count.set-aside.json"), "utf8")).toBe('{"n":"three"}');
  });

  it("makes a read wait until the build holds the files, so it loads what its predecessor kept last", async () => {
    const path = await folder();
    await mkdir(path);
    await writeFile(join(path, "count.json"), '{"n":1}');
    const files = keptFiles(path);
    const read = files.storage.read("count");
    expect(await settled(read)).toBe(false);
    // The predecessor keeps a later value before the hand-over.
    await writeFile(join(path, "count.json"), '{"n":2}');
    files.hold(true);
    expect(await read).toBe('{"n":2}');
  });

  it("refuses writes once released, and leaves the file as last kept", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold(true);
    await files.storage.write("count", '{"n":100}');
    await files.release();
    await expect(files.storage.write("count", '{"n":200}')).rejects.toThrow(RELEASED);
    expect(RELEASED).toBe("another build of the deck holds its kept data now");
    expect(await readFile(join(path, "count.json"), "utf8")).toBe('{"n":100}');
  });

  it("resolves release only once the saves already under way have finished", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold(true);
    const order: string[] = [];
    // A save does file system work, which finishes on a later turn than any
    // promise that does none; a release that did not wait would come first.
    const saving = files.storage.write("count", '{"n":100}').then(() => { order.push("saved"); });
    await files.release();
    order.push("released");
    expect(order).toEqual(["saved", "released"]);
    expect(readFileSync(join(path, "count.json"), "utf8")).toBe('{"n":100}');
    await saving;
  });

  it("removes a save's stray temporary file when it is handed the folder, before it reads or writes", async () => {
    const path = await folder();
    await mkdir(path);
    await writeFile(join(path, "count.json"), '{"n":1}');
    await writeFile(join(path, "count.json.0b5e1c7a-stray.tmp"), '{"n":2}');
    await writeFile(join(path, "notes.txt"), "not a save");
    const files = keptFiles(path);
    const reading = files.storage.read("count");
    const writing = files.storage.write("count", '{"n":3}');
    files.hold(true);
    expect(await reading).toBe('{"n":1}');
    await writing;
    expect((await readdir(path)).sort()).toEqual(["count.json", "notes.txt"]);
    expect(await readFile(join(path, "count.json"), "utf8")).toBe('{"n":3}');
  });

  it("lets reads proceed in a build released before it ever held the files", async () => {
    const path = await folder();
    await mkdir(path);
    await writeFile(join(path, "count.json"), '{"n":1}');
    const files = keptFiles(path);
    await files.release();
    const read = files.storage.read("count");
    expect(await settled(read)).toBe(true);
    expect(await read).toBe('{"n":1}');
    await expect(files.storage.write("count", '{"n":2}')).rejects.toThrow(RELEASED);
  });

  it("rejects a read the file system refuses, rather than reporting nothing kept", async () => {
    const path = await folder();
    await mkdir(path);
    await writeFile(join(path, "count.json"), '{"n":1}');
    await chmod(join(path, "count.json"), 0o000);
    const files = keptFiles(path);
    files.hold(true);
    await expect(files.storage.read("count")).rejects.toThrow(/EACCES/);
  });

  it("rejects a save the file system refuses", async () => {
    const path = await folder();
    await mkdir(path);
    await chmod(path, 0o500);
    const files = keptFiles(path);
    files.hold(true);
    await expect(files.storage.write("count", '{"n":1}')).rejects.toThrow(/EACCES/);
    await chmod(path, 0o700);
  });
});

/** Old kept data inside an isolated home, with no app storage or ownership assumptions. */
async function oldProfile(profileName: string, legacyName: string) {
  const home = await folder();
  const legacy = join(home, ".local/state/liquideck", legacyName);
  await mkdir(legacy, { recursive: true });
  await writeFile(join(legacy, "count.json"), '{"n":42}');
  return { home, profileName, legacy };
}

describe("old kept folders", () => {
  it.each([
    ["my-deck", "my-deck", "count"],
    ["Deck", "~_0044eck", "Light.undo"],
    ["@team/a-b", "~_0040team_002fa-b", "Count.set-aside"],
  ])("requires a move for %s when its former %s folder has only %s", async (profileName, formerName, savedName) => {
    const home = await folder();
    const former = join(home, ".local/state/liquideck", formerName);
    const target = keptFolder(home, profileName);
    const savedFile = `${keptFileStem(savedName)}.json`;
    await mkdir(former, { recursive: true });
    await writeFile(join(former, savedFile), '{"n":42}');
    // An empty destination cannot waive the move for an exactly identified profile.
    await mkdir(target, { recursive: true });
    await writeFile(join(target, "count.json.interrupted.tmp"), '{}');
    const files = keptFiles(target, { home, profileName });
    files.hold(true);
    const instructions = "Stop the old plugin";
    await expect(files.storage.read("count")).rejects.toThrow(instructions);
    await expect(files.storage.read("light.undo")).rejects.toThrow(instructions);
    await expect(files.storage.write("count", '{}')).rejects.toThrow(instructions);
    await expect(files.storage.write("count.set-aside", '{}')).rejects.toThrow(instructions);
    await expect(files.storage.writeDurably?.("light.undo", '{}', undefined)).rejects.toThrow(instructions);
    expect(await readFile(join(former, savedFile), "utf8")).toBe('{"n":42}');
    expect(await readdir(former)).toEqual([savedFile]);
    expect(await readdir(target)).toEqual(["count.json.interrupted.tmp"]);
    await files.release();
  });

  it("leaves an altered name's old data untouched and refuses access with both folder names", async () => {
    const p = await oldProfile("@team/a-b", "-team-a-b");
    await writeFile(join(p.legacy, "count.set-aside.json"), '{"n":"old"}');
    const target = keptFolder(p.home, p.profileName);
    const files = keptFiles(target, p);
    files.hold(true);
    for (const location of [p.legacy, target]) {
      await expect(files.storage.read("count")).rejects.toThrow(location);
      await expect(files.storage.write("count", '{"n":0}')).rejects.toThrow(location);
    }
    expect(await readFile(join(p.legacy, "count.json"), "utf8")).toBe('{"n":42}');
    expect(await readFile(join(p.legacy, "count.set-aside.json"), "utf8")).toBe('{"n":"old"}');
    await expect(readdir(target)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("loads existing new data while leaving an old folder untouched", async () => {
    const p = await oldProfile("@team/a-b", "-team-a-b");
    const target = keptFolder(p.home, p.profileName);
    await mkdir(target, { recursive: true });
    await writeFile(join(target, "count.json"), '{"n":99}');
    const files = keptFiles(target, p);
    files.hold(true);
    expect(await files.storage.read("count")).toBe('{"n":99}');
    expect(await readFile(join(p.legacy, "count.json"), "utf8")).toBe('{"n":42}');
    expect(await readFile(join(target, "count.json"), "utf8")).toBe('{"n":99}');
  });

  it.each([["@me/deck", "-me-deck"], [".", "liquideck"]])("lets %s recover by creating its own folder without taking %s's data", async (profileName, legacyName) => {
    const p = await oldProfile(profileName, legacyName);
    const target = keptFolder(p.home, profileName);
    const files = keptFiles(target, p);
    files.hold(true);
    await expect(files.storage.read("count")).rejects.toThrow(p.legacy);
    await mkdir(target, { recursive: true });
    expect(await files.storage.read("count")).toBeUndefined();
    await files.storage.write("count", '{"n":1}');
    expect(await files.storage.read("count")).toBe('{"n":1}');
    expect(await readFile(join(p.legacy, "count.json"), "utf8")).toBe('{"n":42}');
  });

  it.each([["@me/deck", "-me-deck"], [".", "liquideck"]])("lets %s load its recovered value after a manual move from %s", async (profileName, legacyName) => {
    const p = await oldProfile(profileName, legacyName);
    const target = keptFolder(p.home, profileName);
    const files = keptFiles(target, p);
    files.hold(true);
    await expect(files.storage.read("count")).rejects.toThrow(p.legacy);
    await mkdir(dirname(target), { recursive: true });
    await rename(p.legacy, target);
    expect(await files.storage.read("count")).toBe('{"n":42}');
    await expect(readdir(p.legacy)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each(["former", "new"])("refuses reads, saves and cleanup when the %s profile folder cannot be listed", async side => {
    const p = await oldProfile("my-deck", "my-deck");
    const target = keptFolder(p.home, p.profileName);
    await mkdir(target, { recursive: true });
    const blocked = side === "former" ? p.legacy : target;
    await writeFile(join(blocked, "count.json.interrupted.tmp"), '{}');
    await chmod(blocked, 0o300);
    const files = keptFiles(target, p);
    try {
      files.hold(true);
      await expect(files.storage.read("count")).rejects.toThrow(/EACCES/);
      await expect(files.storage.write("count", '{}')).rejects.toThrow(/EACCES/);
      await expect(files.storage.writeDurably?.("light.undo", '{}', undefined)).rejects.toThrow(/EACCES/);
    } finally {
      await files.release();
      await chmod(blocked, 0o700);
    }
    expect(await readFile(join(blocked, "count.json.interrupted.tmp"), "utf8")).toBe('{}');
    expect(await readFile(join(p.legacy, "count.json"), "utf8")).toBe('{"n":42}');
    expect(await readdir(target)).toEqual(side === "former" ? [] : ["count.json.interrupted.tmp"]);
  });

  it("refuses a new profile symlink pointing at the former profile", async () => {
    const p = await oldProfile("my-deck", "my-deck");
    const target = join(p.home, ".local/state/liquideck-kept/my-deck");
    await mkdir(dirname(target), { recursive: true });
    await symlink(p.legacy, target, "dir");
    const files = keptFiles(target, p);
    files.hold(true);
    await expect(files.storage.read("count")).rejects.toThrow(/directory/);
    await expect(files.storage.write("count", '{}')).rejects.toThrow(/directory/);
    expect(await readFile(join(p.legacy, "count.json"), "utf8")).toBe('{"n":42}');
    await files.release();
  });

  it("refuses a saved-value entry in the destination that points into the former store", async () => {
    const p = await oldProfile("my-deck", "my-deck");
    const target = join(p.home, ".local/state/liquideck-kept/my-deck");
    await mkdir(target, { recursive: true });
    await symlink(join(p.legacy, "count.json"), join(target, "count.json"));
    const files = keptFiles(target, p);
    files.hold(true);
    await expect(files.storage.read("count")).rejects.toThrow(/regular file/);
    await expect(files.storage.write("count", '{}')).rejects.toThrow(/regular file/);
    expect(await readFile(join(p.legacy, "count.json"), "utf8")).toBe('{"n":42}');
    await files.release();
  });

  it("refuses over-long folder names instead of shortening their identity", () => {
    for (const name of ["/".repeat(60), "a".repeat(256)]) {
      expect(() => keptFolder("/unused", name)).toThrow(/255 bytes/);
    }
  });
});

it.each([
  ["deck", "deck", "count"],
  ["Deck", "~_0044eck", "Count.undo"],
  ["@team/a-b", "-team-a-b", "Count.set-aside"],
])("keeps %s's %s predecessor separate when its staged %s save finishes late", async (profileName, formerName, name) => {
  const home = await folder();
  const former = join(home, ".local/state/liquideck", formerName);
  const target = keptFolder(home, profileName);
  // The explicit path is the former writer's fixed destination. Its file
  // format and final atomic rename are the same as the new store's.
  const old = keptFiles(former);
  const current = keptFiles(target, { home, profileName });
  const file = `${keptFileStem(name)}.json`;
  const save = async (store: typeof old, value: string): Promise<void> => {
    if (name.endsWith(".undo")) await store.storage.writeDurably?.(name, value, undefined);
    else await store.storage.write(name, value);
  };
  const staged = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  const { rename: actualRename } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  old.hold(true);
  vi.mocked(rename).mockImplementationOnce(async (from, to) => {
    staged.resolve(undefined);
    await resume.promise;
    await actualRename(from, to);
  });
  const late = save(old, '{"value":"former"}');
  try {
    await Promise.race([staged.promise, late]);
    current.hold(true);
    await save(current, '{"value":"current"}');
    await expect(readFile(join(target, file), "utf8")).resolves.toBe('{"value":"current"}');
  } finally {
    resume.resolve(undefined);
    await Promise.all([late, old.release(), current.release()]);
  }
  await expect(readFile(join(former, file), "utf8")).resolves.toBe('{"value":"former"}');
  const restarted = keptFiles(target, { home, profileName });
  restarted.hold(true);
  await expect(restarted.storage.read(name)).resolves.toBe('{"value":"current"}');
  await restarted.release();
});
