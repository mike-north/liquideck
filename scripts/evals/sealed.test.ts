/**
 * The sealed scorer's parts that need no sandbox: the wire's value form and
 * its parsers of what the child writes (`wire.ts`), the client that breaks
 * on a reply that is not one (`sealed-runner.ts`), the sealed deck seen
 * through a scripted child, and the profile and environment `seal.ts`
 * writes. The seal itself is proved on a real deck in
 * `prepared-run.test.ts` (macOS) and by `check-refusals.ts`.
 *
 * Expected values are written from the module comments of `wire.ts`,
 * `sealed-runner.ts` and `seal.ts`, never read from what the code returned.
 *
 * @see https://www.json.org/ for what JSON writes and what it cannot.
 * @see https://reverse.put.as/wp-content/uploads/2011/09/Apple-Sandbox-Guide-v1.0.pdf for Seatbelt's profile language.
 */
import { lstat, mkdir, readFile, readlink, realpath, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import { afterEach, describe, expect, it, vi } from "vitest";

import { PAGE } from "../fixtures/deck.ts";
import type { ProjectionJson } from "../fixtures/deck.ts";
import { runPaths } from "./run-dir.ts";
import { CHILD_MODULES, SYSTEM_READS, prepareSealedWork, sealProfile, sealedCommand, sealedEnv, sealedPlaces, sealedWork } from "./seal.ts";
import { REPLY_TIMEOUT_MS, WireClient, sealedDeck } from "./sealed-runner.ts";
import { MAX_ERROR_CHARS, MAX_MESSAGE_CHARS, decodeValue, encodeValue, parseReply, parseSnapshot } from "./wire.ts";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

/** A round trip through the wire's form, as JSON. */
function across(value: unknown): unknown {
  return decodeValue(JSON.parse(JSON.stringify(encodeValue(value))));
}

describe("the wire's value form", () => {
  it("carries a date, an invalid date, undefined, NaN, the infinities and -0 as they were", () => {
    const back = across({ due: new Date("2026-11-02T10:40:00.000Z"), never: new Date(Number.NaN), gone: undefined, list: [undefined, 1], glow: Number.NaN, up: Number.POSITIVE_INFINITY, down: Number.NEGATIVE_INFINITY, zero: -0 }) as Record<string, unknown>;
    expect(back["due"]).toEqual(new Date("2026-11-02T10:40:00.000Z"));
    expect(Number.isNaN((back["never"] as Date).getTime())).toBe(true);
    expect("gone" in back).toBe(true);
    expect(back["gone"]).toBeUndefined();
    expect(back["list"]).toEqual([undefined, 1]);
    expect(back["glow"]).toBeNaN();
    expect(back["up"]).toBe(Number.POSITIVE_INFINITY);
    expect(back["down"]).toBe(Number.NEGATIVE_INFINITY);
    expect(Object.is(back["zero"], -0)).toBe(true);
  });

  it("brings back an object that only looks like a tag as that object", () => {
    expect(across({ $date: "2026-11-02T10:40:00.000Z" })).toEqual({ $date: "2026-11-02T10:40:00.000Z" });
    expect(across([{ $undefined: true, other: 1 }])).toEqual([{ $undefined: true, other: 1 }]);
  });

  it("carries a plain object declared in another JavaScript realm, as a shape's list item may be", () => {
    const foreign: unknown = runInNewContext('({ choice: { oneOf: [{ label: "string" }] } })');
    expect(across(foreign)).toEqual({ choice: { oneOf: [{ label: "string" }] } });
  });

  it("refuses what is not a value: a class instance, a function, a bigint", () => {
    expect(() => encodeValue({ seen: new Map() })).toThrow(/value\.seen is a class instance/);
    const foreignInstance: unknown = runInNewContext("({ seen: new (class Seen {})() })");
    expect(() => encodeValue(foreignInstance)).toThrow(/value\.seen is a class instance/);
    // A class whose prototype has none, as with `extends null`, is as deep as a plain object.
    class Bare {
      get oneOf(): string[] { return ["on"]; }
    }
    Object.setPrototypeOf(Bare.prototype, null);
    expect(() => encodeValue({ mode: new Bare() })).toThrow(/value\.mode is a class instance/);
    expect(() => encodeValue([() => 1])).toThrow(/value\[0\] is a function/);
    expect(() => encodeValue(1n)).toThrow(/bigint/);
  });

  it("refuses a malformed tag, and a $ key outside a $object", () => {
    expect(() => decodeValue({ $date: "yesterday" })).toThrow(/\$date must be an ISO 8601 date/);
    expect(() => decodeValue({ $number: "1" })).toThrow(/\$number must be/);
    expect(() => decodeValue({ $undefined: false })).toThrow(/\$undefined must be true/);
    expect(() => decodeValue({ $date: "2026-11-02T10:40:00.000Z", extra: 1 })).toThrow(/key starting with \$ outside a \$object/);
  });
});

/** A projection as `projectionJson` writes it. */
const LOOK: ProjectionJson = { texts: ["3", "past due"], color: "#ff3b30", glow: 1, moves: null };

/** A snapshot with one key shown at the top left, as the child writes it. */
function snapshotWith(first: unknown, fired: unknown[] = []): Record<string, unknown> {
  const keys = Array.from({ length: PAGE.rows * PAGE.columns }, (_, index) => (index === 0 ? first : { texts: [], shows: null }));
  return { page: "Home", keys, fired };
}

describe("reading what the child writes", () => {
  it("reads a reply with a value, decoded, or with an error, cut to its longest", () => {
    expect(parseReply(JSON.stringify({ id: 3, value: encodeValue({ glow: Number.NaN }) }))).toEqual({ id: 3, value: { glow: Number.NaN } });
    expect(parseReply(JSON.stringify({ id: 4, error: "x".repeat(MAX_ERROR_CHARS + 10) }))).toEqual({ id: 4, error: "x".repeat(MAX_ERROR_CHARS) });
  });

  it("refuses a line that is not a reply: not JSON, not an object, a key too many, an id that is no whole number, or too long", () => {
    expect(() => parseReply("hello from the deck")).toThrow(/not JSON/);
    expect(() => parseReply("[1]")).toThrow(/must be an object/);
    expect(() => parseReply(JSON.stringify({ id: 1, value: 1, ok: true }))).toThrow(/\{ id, value \} or \{ id, error \}/);
    expect(() => parseReply(JSON.stringify({ id: -1, error: "x" }))).toThrow(/id must be a whole number/);
    expect(() => parseReply(JSON.stringify({ id: 1.5, value: 1 }))).toThrow(/id must be a whole number/);
    expect(() => parseReply(`"${"x".repeat(MAX_MESSAGE_CHARS)}"`)).toThrow(/longer than/);
  });

  it("reads a snapshot: a page, one key per slot, each blank, projected or failed, and what fired", () => {
    const snapshot = parseSnapshot(snapshotWith({ texts: ["3"], shows: { projection: { ...LOOK, glow: Number.NaN } } }, [{ action: "open", payload: { at: { $date: "2026-11-02T10:40:00.000Z" } } }]));
    expect(snapshot.page).toBe("Home");
    expect(snapshot.keys).toHaveLength(36);
    expect(snapshot.keys[0]?.shows).toEqual({ projection: { ...LOOK, glow: Number.NaN } });
    expect(snapshot.keys[1]).toEqual({ texts: [], shows: null });
    expect(snapshot.fired).toEqual([{ action: "open", payload: { at: { $date: "2026-11-02T10:40:00.000Z" } } }]);
    expect(parseSnapshot(snapshotWith({ texts: [], shows: { error: "projectTree threw" } })).keys[0]?.shows).toEqual({ error: "projectTree threw" });
  });

  it("refuses a snapshot with a key too few, a projection missing a field or with one too many, or a payload that is not JSON", () => {
    expect(() => parseSnapshot({ ...snapshotWith({ texts: [], shows: null }), keys: [] })).toThrow(/a list of 36 keys/);
    const noGlow = { texts: LOOK.texts, color: LOOK.color, moves: LOOK.moves };
    expect(() => parseSnapshot(snapshotWith({ texts: ["3"], shows: { projection: noGlow } }))).toThrow(/keys\[0\]\.shows\.projection must be \{ texts, color, glow, moves \}/);
    expect(() => parseSnapshot(snapshotWith({ texts: ["3"], shows: { projection: { ...LOOK, verdict: "pass" } } }))).toThrow(/must be \{ texts, color, glow, moves \}/);
    expect(() => parseSnapshot(snapshotWith({ texts: [], shows: null }, [{ action: "open", payload: Number.NaN }]))).toThrow(/fired\[0\] must be \{ action, payload\? \} with a JSON payload/);
    expect(() => parseSnapshot(snapshotWith({ texts: [3], shows: null }))).toThrow(/texts must be a list of strings/);
  });
});

/** A wire whose far end is the test: what the client sends is kept, and the test writes the child's lines. */
class TestWire extends Duplex {
  readonly sent: Record<string, unknown>[] = [];
  answer: (request: Record<string, unknown>) => unknown = () => undefined;
  override _read(): void {
    // The test pushes the child's lines when it chooses.
  }
  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    for (const line of chunk.toString("utf8").split("\n").filter((each) => each !== "")) {
      const request = JSON.parse(line) as Record<string, unknown>;
      this.sent.push(request);
      const reply = this.answer(request);
      if (reply !== undefined) {
        setImmediate(() => this.push(typeof reply === "string" ? reply : `${JSON.stringify(reply)}\n`));
      }
    }
    done();
  }
}

describe("the client of the wire", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("matches each reply to its request, and rejects with the child's error", async () => {
    const wire = new TestWire();
    wire.answer = (request) => (request["op"] === "start" ? { id: request["id"], value: encodeValue({ ok: 1 }) } : { id: request["id"], error: "no deck" });
    const client = new WireClient(wire);
    await expect(client.call({ op: "start" })).resolves.toEqual({ ok: 1 });
    await expect(client.call({ op: "replug" })).rejects.toThrow("no deck");
    expect(client.broken).toBeUndefined();
  });

  it("breaks for good on an answer to a request nothing is waiting on, as a forged reply sent ahead of the child's is", async () => {
    const wire = new TestWire();
    let stopped = 0;
    const client = new WireClient(wire, () => (stopped += 1));
    wire.answer = (request) => `${JSON.stringify({ id: request["id"], value: encodeValue({ sources: [] }) })}\n${JSON.stringify({ id: request["id"], value: encodeValue({ sources: [] }) })}\n`;
    await expect(client.call({ op: "load" })).resolves.toEqual({ sources: [] });
    await new Promise((resolve) => setImmediate(resolve));
    expect(client.broken).toMatch(/broke its protocol.*answered request 0, which is not waiting/);
    await expect(client.call({ op: "start" })).rejects.toThrow(/broke its protocol/);
    expect(stopped).toBe(1);
  });

  it("breaks on a line that is not a reply, and fails the request waiting", async () => {
    const wire = new TestWire();
    wire.answer = () => "console.log from the deck\n";
    const client = new WireClient(wire);
    await expect(client.call({ op: "load" })).rejects.toThrow(/broke its protocol.*not JSON/);
  });

  it("breaks when the child does not answer in time", async () => {
    vi.useFakeTimers();
    const client = new WireClient(new TestWire());
    const waiting = client.call({ op: "load" });
    vi.advanceTimersByTime(REPLY_TIMEOUT_MS);
    await expect(waiting).rejects.toThrow(/did not answer load within 120 s/);
  });
});

describe("the sealed deck, through a scripted child", () => {
  /** A child that loads one source and answers every step with a snapshot whose top-left key shows the last value served. */
  function scripted(): { wire: TestWire; client: WireClient } {
    const wire = new TestWire();
    let shown = "…";
    wire.answer = (request) => {
      const snapshot = (): unknown => snapshotWith({ texts: [shown], shows: shown === "bad" ? { error: "the tree is not a projection" } : { projection: { ...LOOK, texts: [shown] } } }, shown === "…" ? [] : [{ action: "open" }]);
      switch (request["op"]) {
        case "load":
          return { id: request["id"], value: encodeValue({ sources: [{ name: "omnifocus", shape: { pastDue: "integer", "due?": "date" } }] }) };
        case "start":
          return { id: request["id"], value: encodeValue({ deck: 0, snapshot: snapshot() }) };
        case "serve": {
          const value = decodeValue(request["value"]) as { pastDue: number };
          shown = value.pastDue === 99 ? "bad" : String(value.pastDue);
          return { id: request["id"], value: encodeValue(snapshot()) };
        }
        default:
          return { id: request["id"], value: encodeValue(snapshot()) };
      }
    };
    return { wire, client: new WireClient(wire) };
  }

  it("serves through the wire, dates tagged, and reads what each key shows after the step", async () => {
    const { wire, client } = scripted();
    const loaded = await sealedDeck(client, "/run/project", "/run/scoring/deck.mjs");
    expect(loaded.sources.map((source) => [source.name, source.shape])).toEqual([["omnifocus", { pastDue: "integer", "due?": "date" }]]);
    const [omnifocus] = loaded.sources;
    if (omnifocus === undefined) {
      throw new Error("no source");
    }
    const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
    expect(live.page).toBe("Home");
    expect(live.key(0, 0).texts).toEqual(["…"]);
    await live.serve(omnifocus, { pastDue: 3, due: new Date("2026-11-02T10:40:00.000Z") });
    expect(wire.sent.at(-1)).toEqual({ op: "serve", deck: 0, source: 0, value: { pastDue: 3, due: { $date: "2026-11-02T10:40:00.000Z" } }, id: 2 });
    expect(live.key(0, 0).texts).toEqual(["3"]);
    expect(loaded.projectTree(live.key(0, 0).shows)).toEqual({ ...LOOK, texts: ["3"] });
    expect(live.fired).toEqual([{ action: "open" }]);
    expect(live.key(0, 1).shows).toBeNull();
  });

  it("throws the child's projection error where projecting the key would have thrown, and refuses a key off the page", async () => {
    const { client } = scripted();
    const loaded = await sealedDeck(client, "/run/project", "/run/scoring/deck.mjs");
    const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
    const [omnifocus] = loaded.sources;
    if (omnifocus === undefined) {
      throw new Error("no source");
    }
    await live.serve(omnifocus, { pastDue: 99 });
    const shows = live.key(0, 0).shows;
    expect(() => loaded.projectTree(shows)).toThrow("the tree is not a projection");
    expect(() => live.key(PAGE.rows, 0)).toThrow(RangeError);
    expect(() => loaded.projectTree({ texts: ["forged"] })).toThrow(/projects only the trees its keys show/);
  });
});

describe("the seal's profile and environment", () => {
  const PATHS = runPaths("/private/var/folders/xy/T/liquideck-runs/jsx-10");
  const PLACES = {
    node: "/Users/someone/.nodenv/versions/24.14.0/bin/node",
    reads: { files: ["/repo/scripts/evals/scoring-child.ts"], dirs: ['/repo/node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild', '/runs/a "quoted" run/scoring/deck'] },
    writes: ['/runs/a "quoted" run/scoring/deck'],
    runs: { files: ["/repo/node_modules/.pnpm/@esbuild+darwin-arm64/bin/esbuild"], dirs: ['/runs/a "quoted" run/scoring/deck/project/node_modules'] },
  };

  it("denies everything first, so every allow after it is the only way through, and allows no network, Mach service or Apple Event", () => {
    const profile = sealProfile(PLACES);
    const lines = profile.split("\n");
    expect(lines.slice(0, 2)).toEqual(["(version 1)", "(deny default)"]);
    expect(profile).not.toMatch(/\(allow default\)|\(allow network|\(allow mach-lookup|\(allow appleevent-send|\(allow iokit|\(allow ipc/);
    expect(profile).toContain('(literal "/Users/someone/.nodenv/versions/24.14.0/bin/node")');
    expect(profile).toContain('(subpath "/runs/a \\"quoted\\" run/scoring/deck")');
    expect(profile).toContain("(allow process-info* (target same-sandbox))");
    expect(profile).toContain("(allow signal (target same-sandbox))");
  });

  it("allows writes only under the process's own work directory, and /dev/null", () => {
    const writes = sealProfile(PLACES).split("\n(allow ").find((rule) => rule.startsWith("file-write*"));
    expect(writes?.split("\n").slice(1).map((line) => line.trim())).toEqual(['(literal "/dev/null")', '(subpath "/runs/a \\"quoted\\" run/scoring/deck"))']);
  });

  it("names each process's work directory under the run's scoring directory: a copy of the project, a home and a temporary directory", () => {
    expect(sealedWork(PATHS, "deck")).toEqual({
      dir: join(PATHS.scoring, "deck"),
      project: join(PATHS.scoring, "deck", "project"),
      home: join(PATHS.scoring, "deck", "home"),
      tmp: join(PATHS.scoring, "deck", "tmp"),
    });
  });

  it("reads of the run only the process's work directory, and under the supervisor's home only Node's binary, the child's modules and the bundler's packages (seal review 3)", async () => {
    const run = runPaths(join(await realpath(await temporary.make(join(tmpdir(), "liquideck-seal-"))), "run"));
    await mkdir(run.project, { recursive: true });
    const work = await prepareSealedWork(run, "deck");
    const places = await sealedPlaces(work);
    // Two places count as the supervisor's home: the `HOME` the suite runs under, which is everything under the user's home (`~/.ssh` and
    // the rest) in a normal run, and the folder holding the repository, which a temporary `HOME` does not contain. Under the normal `HOME`
    // this is at least as strict as checking `HOME` alone; under a temporary one it still covers the repository's parent.
    const root = `${await realpath(fileURLToPath(new URL("../../", import.meta.url)))}/`;
    const homes = [homedir(), dirname(root.slice(0, -1))];
    const files = [places.node, join(root, "package.json"), ...CHILD_MODULES.map((module) => join(root, module))];
    const underHome = (path: string): boolean => homes.some((home) => path === home || path.startsWith(`${home}/`));
    const underRun = (path: string): boolean => path === run.dir || path.startsWith(`${run.dir}/`);
    expect(places.reads.files.filter(underHome).every((file) => files.includes(file))).toBe(true);
    expect(places.reads.dirs.filter(underHome).map((dir) => dir.replace(root, "<repo>/"))).toEqual([
      expect.stringMatching(/^<repo>\/node_modules\/\.pnpm\/esbuild@[^/]+\/node_modules\/esbuild$/),
      expect.stringMatching(/^<repo>\/node_modules\/\.pnpm\/@esbuild\+[^/]+@[^/]+\/node_modules\/@esbuild\/[^/]+$/),
    ]);
    expect([...places.reads.files, ...places.reads.dirs].filter(underRun)).toEqual([work.dir]);
    expect(places.node).toMatch(/\/bin\/node$/);
    expect([...SYSTEM_READS.files, ...SYSTEM_READS.dirs].some(underHome)).toBe(false);
    expect(places.writes).toEqual([work.dir]);
    expect(places.runs.dirs).toEqual([join(work.project, "node_modules")]);
  });

  it("passes the profile on the command line, never as a file a sealed process could write (seal review 1)", async () => {
    const run = runPaths(join(await realpath(await temporary.make(join(tmpdir(), "liquideck-seal-"))), "run"));
    await mkdir(run.project, { recursive: true });
    const work = await prepareSealedWork(run, "deck");
    const { command, prefix } = await sealedCommand(work);
    expect(command).toBe("/usr/bin/sandbox-exec");
    expect(prefix[0]).toBe("-p");
    expect(prefix[1]).toBe(sealProfile(await sealedPlaces(work)));
    expect(prefix).not.toContain("-f");
    expect(prefix[2]).toBe(await realpath(process.execPath));
  });

  it("copies the project into a fresh work directory, keeping a link as a link and leaving out what an earlier scoring left", async () => {
    const run = runPaths(join(await realpath(await temporary.make(join(tmpdir(), "liquideck-seal-"))), "run"));
    await mkdir(join(run.project, "src"), { recursive: true });
    await writeFile(join(run.project, "src", "deck.ts"), "export {};\n");
    await symlink("/stand-in/outside", join(run.project, "src", "out.ts"));
    const stale = sealedWork(run, "deck");
    await mkdir(stale.project, { recursive: true });
    await writeFile(join(stale.project, "left-by-a-sealed-process.ts"), "x\n");
    const work = await prepareSealedWork(run, "deck");
    expect(await readFile(join(work.project, "src", "deck.ts"), "utf8")).toBe("export {};\n");
    expect((await lstat(join(work.project, "src", "out.ts"))).isSymbolicLink()).toBe(true);
    expect(await readlink(join(work.project, "src", "out.ts"))).toBe("/stand-in/outside");
    await expect(lstat(join(work.project, "left-by-a-sealed-process.ts"))).rejects.toThrow(/ENOENT/);
    expect((await lstat(work.home)).isDirectory()).toBe(true);
    expect((await lstat(work.tmp)).isDirectory()).toBe(true);
  });

  it("gives a sealed process its work directory's home and temporary directory, and no credential", () => {
    const work = sealedWork(PATHS, "commands");
    const env = sealedEnv(work, "Pacific/Kiritimati", { HOME: "/Users/someone", CLAUDE_CODE_OAUTH_TOKEN: "token", ANTHROPIC_API_KEY: "key", LANG: "en_GB.UTF-8", PATH: "/opt/bin" });
    expect(env["HOME"]).toBe(work.home);
    expect(env["TMPDIR"]).toBe(work.tmp);
    expect(env["TZ"]).toBe("Pacific/Kiritimati");
    expect(env["LANG"]).toBe("en_GB.UTF-8");
    expect(Object.keys(env).sort()).toEqual(["HOME", "LANG", "PATH", "TMPDIR", "TZ"]);
    expect(env["PATH"]?.split(":").slice(1)).toEqual(["/usr/bin", "/bin"]);
  });
});
