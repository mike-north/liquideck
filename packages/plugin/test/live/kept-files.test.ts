/**
 * The plugin's kept-data files and their hand-over between a push's two
 * builds. Expectations come from `docs/research/kept-sources.md` §3: the
 * folder `~/.local/state/liquideck/<profile name>/`, the profile name reduced
 * as the packer reduces it; one `<name>.json` per kept source, replaced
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
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { RELEASED, keptFileStem, keptFiles, keptFolder } from "../../src/live/kept-files.js";
import { userHome } from "../../src/live/user-home.js";

const cleanup: string[] = [];
afterEach(async () => { for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true }); });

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
  it("is ~/.local/state/liquideck/<profile name>", () => {
    expect(keptFolder("/Users/someone", "my-deck")).toBe("/Users/someone/.local/state/liquideck/my-deck");
  });

  it("reduces the profile name as the packer does, so a scoped name stays one folder", () => {
    expect(keptFolder("/Users/someone", "@scope/deck")).toBe("/Users/someone/.local/state/liquideck/-scope-deck");
    expect(keptFolder("/Users/someone", "")).toBe("/Users/someone/.local/state/liquideck/liquideck");
  });

  it("never leaves the liquideck folder for a name of . or ..", () => {
    expect(keptFolder("/Users/someone", "..")).toBe("/Users/someone/.local/state/liquideck/liquideck");
    expect(keptFolder("/Users/someone", ".")).toBe("/Users/someone/.local/state/liquideck/liquideck");
  });

  it("is the path the guide documents, which says a renamed profile starts from initial", () => {
    const guide = readFileSync(new URL("../../../../docs/kept-sources.md", import.meta.url), "utf8");
    expect(guide).toContain("~/.local/state/liquideck/<profile name>/<file name>.json");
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
    files.hold();
    await expect(files.storage.read("count")).rejects.toThrow(why.message);
    await expect(files.storage.write("count", '{"n":1}')).rejects.toThrow(why.message);
    await files.release();
  });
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
    files.hold();
    expect(await files.storage.read("count")).toBeUndefined();
  });

  it("keeps each name in <name>.json, making the folder at the first save and leaving no temporary file", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold();
    await files.storage.write("count", '{"n":1}');
    await files.storage.write("count", '{"n":2}');
    expect(await readFile(join(path, "count.json"), "utf8")).toBe('{"n":2}');
    expect(await files.storage.read("count")).toBe('{"n":2}');
    expect(await readdir(path)).toEqual(["count.json"]);
  });

  it("keeps two names that differ only by case in two files that differ in more than case, each with its own data", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold();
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
    files.hold();
    await files.storage.write("lightsTimer", '{"on":true}');
    expect(await readFile(join(path, "lights_timer.json"), "utf8")).toBe('{"on":true}');
  });

  it("keeps a set-aside name beside it as <name>.set-aside.json", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold();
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
    files.hold();
    expect(await read).toBe('{"n":2}');
  });

  it("refuses writes once released, and leaves the file as last kept", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold();
    await files.storage.write("count", '{"n":100}');
    await files.release();
    await expect(files.storage.write("count", '{"n":200}')).rejects.toThrow(RELEASED);
    expect(RELEASED).toBe("another build of the deck holds its kept data now");
    expect(await readFile(join(path, "count.json"), "utf8")).toBe('{"n":100}');
  });

  it("resolves release only once the saves already under way have finished", async () => {
    const path = await folder();
    const files = keptFiles(path);
    files.hold();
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
    files.hold();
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
    files.hold();
    await expect(files.storage.read("count")).rejects.toThrow(/EACCES/);
  });

  it("rejects a save the file system refuses", async () => {
    const path = await folder();
    await mkdir(path);
    await chmod(path, 0o500);
    const files = keptFiles(path);
    files.hold();
    await expect(files.storage.write("count", '{"n":1}')).rejects.toThrow(/EACCES/);
    await chmod(path, 0o700);
  });
});
