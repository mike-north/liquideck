/**
 * Packing the whole-deck JSX fixture writes one installable shell and its
 * declared profile. Core and the deck stay together in the project's live
 * build, outside the installable. Assertions describe those boundaries and
 * the profile's slots, rather than snapshots of a generated archive.
 *
 * @see https://docs.elgato.com/streamdeck/sdk/references/manifest
 * @see https://docs.elgato.com/streamdeck/sdk/guides/profiles
 */
import { spawn } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { manifestVersion } from "../src/manifest.js";
import { packDeck } from "../src/pack/pack-deck.js";
import type { PackDeckResult } from "../src/pack/pack-deck.js";
import { useTemporaryHome } from "./temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

const WHOLE_DECK = fileURLToPath(new URL("../../../fixtures/acceptance-deck/src/deck.ts", import.meta.url));

/** A local TCP port with nothing listening on it. */
async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((ready) => { server.listen(0, "127.0.0.1", ready); });
  const address = server.address();
  await new Promise((closed) => { server.close(closed); });
  if (address === null || typeof address === "string") throw new Error("expected a TCP address");
  return address.port;
}

describe("packDeck", () => {
  let outDir: string;
  let result: PackDeckResult;
  /** Whole seconds since the Unix epoch when the pack started, the floor of its default build number. */
  let packedAt: number;

  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), "liquideck-pack-"));
    packedAt = Math.floor(Date.now() / 1000);
    result = await packDeck({ deckModule: WHOLE_DECK, outDir, profileName: "Whole deck" });
  }, 60_000);

  afterAll(async () => {
    await rm(outDir, { recursive: true, force: true });
  });

  it("writes the plugin into the output directory, and no profile beside it to open on its own", async () => {
    expect(result.pluginFile).toBe(join(outDir, "com.liquideck.plugin.streamDeckPlugin"));
    expect((await stat(result.pluginFile)).size).toBeGreaterThan(0);
    expect((await readdir(outDir)).filter((name) => name.endsWith(".streamDeckProfile"))).toEqual([]);
  });

  it("zips the shell, its project configuration and every file the manifest names", async () => {
    const files = Object.keys(unzipSync(new Uint8Array(await readFile(result.pluginFile)))).sort();
    const fixed = [
      "com.liquideck.plugin.sdPlugin/manifest.json",
      "com.liquideck.plugin.sdPlugin/bin/package.json",
      "com.liquideck.plugin.sdPlugin/bin/plugin.js",
      "com.liquideck.plugin.sdPlugin/bin/live.json",
      "com.liquideck.plugin.sdPlugin/imgs/plugin.png",
      "com.liquideck.plugin.sdPlugin/imgs/plugin@2x.png",
      "com.liquideck.plugin.sdPlugin/imgs/category.svg",
      "com.liquideck.plugin.sdPlugin/imgs/key.svg",
      "com.liquideck.plugin.sdPlugin/layouts/slice.json",
      "com.liquideck.plugin.sdPlugin/profiles/Whole deck.streamDeckProfile",
    ];
    for (const file of fixed) expect(files).toContain(file);
    expect(files).toEqual(fixed.sort());
    expect(files).not.toContain("com.liquideck.plugin.sdPlugin/bin/describe.js");
  });

  it.each(["plugin.png", "plugin@2x.png"])("writes a valid checksum for every PNG chunk in %s", async (name) => {
    const icon = await readFile(join(result.stageDir, "imgs", name));
    // After the signature, each chunk stores its data length, four-byte type, data and big-endian CRC.
    let offset = 8;
    do {
      const length = icon.readUInt32BE(offset);
      const checksumAt = offset + 8 + length;
      expect(icon.readUInt32BE(checksumAt)).toBe(crc32(icon.subarray(offset + 4, checksumAt)));
      offset = checksumAt + 4;
    } while (offset < icon.length);
  });

  it("keeps core and the deck out of the installed shell", async () => {
    const zipped = unzipSync(new Uint8Array(await readFile(result.pluginFile)));
    const text = (path: string) => strFromU8(zipped[`com.liquideck.plugin.sdPlugin/bin/${path}`] ?? new Uint8Array(), true);
    // The installed shell owns only the SDK relay, so it must not carry core.
    const holders = Object.keys(zipped)
      .filter((path) => path.endsWith(".js"))
      .filter((path) => strFromU8(zipped[path] ?? new Uint8Array(), true).includes("function defineDeck("));
    expect(holders).toHaveLength(0);
    expect(text("plugin.js")).not.toContain("function mountDeck(");
    expect(text("plugin.js")).toContain("./live.json");
  });

  it("has the runtime read the declared profile from the manifest beside bin/, which the app switches by", async () => {
    const zipped = unzipSync(new Uint8Array(await readFile(result.pluginFile)));
    const runtime = strFromU8(zipped["com.liquideck.plugin.sdPlugin/bin/plugin.js"] ?? new Uint8Array(), true);
    expect(runtime).toContain('new URL("../manifest.json", import.meta.url)');
    expect(Object.keys(zipped)).toContain("com.liquideck.plugin.sdPlugin/manifest.json");
  });

  it("writes a manifest with the package's version and the pack time as its build number, Node 24 and one action for keys and dials", async () => {
    const manifest = JSON.parse(await readFile(join(result.stageDir, "manifest.json"), "utf8")) as Record<string, unknown>;
    const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    const build = Number(String(manifest["Version"]).split(".")[3]);
    expect(build).toBeGreaterThanOrEqual(packedAt);
    expect(build).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    expect(manifest["Version"]).toBe(manifestVersion(packageJson.version, build));
    expect(manifest["UUID"]).toBe("com.liquideck.plugin");
    expect(manifest["CodePath"]).toBe("bin/plugin.js");
    expect(manifest["Nodejs"]).toEqual({ Version: "24" });
  });

  it("declares the profile it carries, for the + XL, to install with the plugin and move the device onto it", async () => {
    const manifest = JSON.parse(await readFile(join(result.stageDir, "manifest.json"), "utf8")) as Record<string, unknown>;
    // Name is the profile's path inside the folder without its extension (manifest reference, Profiles).
    expect(result.profilePath).toBe("profiles/Whole deck");
    expect(manifest["Profiles"]).toEqual([{ Name: "profiles/Whole deck", DeviceType: 13, AutoInstall: true, DontAutoSwitchWhenInstalled: false }]);
    expect((await stat(join(result.stageDir, "profiles", "Whole deck.streamDeckProfile"))).size).toBeGreaterThan(0);
  });

  it("describes the deck for the profile: its pages in order, its dials and its strip", () => {
    expect(result.deck.pages).toEqual(["work", "home", "tasks"]);
    expect(result.deck.dials.length).toBeGreaterThan(0);
    expect(result.deck.stripLayer).toBe(true);
  });

  it("writes a profile with one page per page of the deck, every key placed on each", async () => {
    const entries = unzipSync(new Uint8Array(await readFile(join(result.stageDir, `${result.profilePath}.streamDeckProfile`))));
    const manifestPath = Object.keys(entries).find((path) => /^Profiles\/[^/]+\.sdProfile\/manifest\.json$/.test(path)) ?? "";
    const manifest = JSON.parse(strFromU8(entries[manifestPath] ?? new Uint8Array())) as { Name: string; Pages: { Pages: string[] } };
    expect(manifest.Name).toBe("Whole deck");
    expect(manifest.Pages.Pages).toHaveLength(3);
    const first = `${manifestPath.slice(0, -"manifest.json".length)}Profiles/${(manifest.Pages.Pages[0] ?? "").toUpperCase()}/manifest.json`;
    const pageManifest = JSON.parse(strFromU8(entries[first] ?? new Uint8Array())) as { Controllers: { Type: string; Actions: Record<string, { Settings: { pageIndex: number } }> | null }[] };
    const keypad = pageManifest.Controllers.find((controller) => controller.Type === "Keypad");
    expect(Object.keys(keypad?.Actions ?? {})).toHaveLength(36);
    // Each installed placement must identify its generated layout so retained
    // old settings cannot validate a newly installed shell's different profile.
    expect(keypad?.Actions?.["0,0"]?.Settings).toEqual({ pageIndex: 0, profileKey: { deviceType: 13, pageCount: 3, name: "Whole deck" } });
    const encoder = pageManifest.Controllers.find((controller) => controller.Type === "Encoder");
    expect(Object.keys(encoder?.Actions ?? {})).toHaveLength(6);
  });

  it("installs the shell with the same profile key the generated profile stamps on its placements", async () => {
    const entries = unzipSync(new Uint8Array(await readFile(join(result.stageDir, `${result.profilePath}.streamDeckProfile`))));
    const manifestPath = Object.keys(entries).find((path) => /^Profiles\/[^/]+\.sdProfile\/manifest\.json$/.test(path)) ?? "";
    const manifest = JSON.parse(strFromU8(entries[manifestPath] ?? new Uint8Array())) as { Pages: { Pages: string[] } };
    const first = `${manifestPath.slice(0, -"manifest.json".length)}Profiles/${(manifest.Pages.Pages[0] ?? "").toUpperCase()}/manifest.json`;
    const page = JSON.parse(strFromU8(entries[first] ?? new Uint8Array())) as { Controllers: { Type: string; Actions: Record<string, { Settings: { profileKey: unknown } }> | null }[] };
    const stamped = page.Controllers.find((controller) => controller.Type === "Keypad")?.Actions?.["0,0"]?.Settings.profileKey;
    const config = JSON.parse(await readFile(join(result.stageDir, "bin", "live.json"), "utf8")) as { folder: string; profileKey: unknown };
    const shell = config.profileKey;
    const current = (await readFile(join(config.folder, "current"), "utf8")).trim();
    const built = (JSON.parse(await readFile(join(config.folder, current, "build.json"), "utf8")) as { profileKey: unknown }).profileKey;
    expect(shell).toEqual(stamped);
    expect(built).toEqual(stamped);
  });

  it("refuses to start from a malformed bin/live.json, naming the file and the remedy", async () => {
    // Runs the packed entry itself, so the check is proven to sit on the real startup path.
    const copy = await mkdtemp(join(tmpdir(), "liquideck-startup-"));
    try {
      await cp(result.stageDir, copy, { recursive: true });
      const config = JSON.parse(await readFile(join(copy, "bin", "live.json"), "utf8")) as { folder: string; profileKey: object };
      await writeFile(join(copy, "bin", "live.json"), JSON.stringify({ ...config, profileKey: { ...config.profileKey, pageCount: 0 } }));
      // The SDK would connect to the Stream Deck app at the port in its launch arguments. Hand it a port that was
      // just free and is closed again, so nothing listens there and the real app is unreachable.
      const port = await unusedPort();
      const child = spawn(process.execPath, [join(copy, "bin", "plugin.js"), "-port", String(port), "-pluginUUID", "sentinel", "-registerEvent", "registerPlugin", "-info", "{}"], { cwd: copy, stdio: "ignore" });
      // The SDK records an uncaught startup error in the plugin's own log and lets the process end; a plugin
      // that did not refuse keeps running, so bound the wait and then judge by the log.
      await new Promise<void>((done) => {
        const bound = setTimeout(() => { child.kill(); done(); }, 4_000);
        child.once("exit", () => { clearTimeout(bound); done(); });
      });
      const logs = await Promise.all((await readdir(join(copy, "logs")).catch(() => [])).map((name) => readFile(join(copy, "logs", name), "utf8")));
      expect(logs.join("\n")).toMatch(/bin\/live\.json is malformed.*pack and install the deck again/s);
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  });

  it("refuses a deck with no pages at the command line, since no profile could describe it", async () => {
    const other = await mkdtemp(join(tmpdir(), "liquideck-pack-"));
    try {
      await expect(packDeck({ deckModule: fileURLToPath(new URL("./secret-deck/no-pages.ts", import.meta.url)), outDir: other, profileName: "x" })).rejects.toThrow(/at least one page/);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it("refuses a module whose default export is not a deck", async () => {
    const other = await mkdtemp(join(tmpdir(), "liquideck-pack-"));
    try {
      await expect(packDeck({ deckModule: fileURLToPath(new URL("./secret-deck/not-a-deck.ts", import.meta.url)), outDir: other, profileName: "x" })).rejects.toThrow();
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });
});


it("packs a 15-key project with a 15-slot profile and no guessed model", async () => {
  const dir = await mkdtemp(join(tmpdir(), "liquideck-15-"));
  try {
    const deckModule = fileURLToPath(new URL("./model-15-deck.ts", import.meta.url));
    const packed = await packDeck({ deckModule, outDir: dir, profileName: "Fifteen" });
    const manifest = JSON.parse(await readFile(join(packed.stageDir, "manifest.json"), "utf8")) as { Profiles: { DeviceType: number }[] };
    expect(manifest.Profiles[0]?.DeviceType).toBe(0);
    const files = unzipSync(new Uint8Array(await readFile(join(packed.stageDir, `${packed.profilePath}.streamDeckProfile`))));
    const packageFile = JSON.parse(strFromU8(files["package.json"] ?? new Uint8Array())) as Record<string, unknown>;
    expect(packageFile).not.toHaveProperty("DeviceModel");
    const rootPath = Object.keys(files).find(path => /^Profiles\/[^/]+\.sdProfile\/manifest\.json$/.test(path)) ?? "";
    const root = JSON.parse(strFromU8(files[rootPath] ?? new Uint8Array())) as { Device: Record<string, unknown>; Pages: { Pages: string[] } };
    expect(root.Device).not.toHaveProperty("Model");
    const pagePath = `${rootPath.slice(0, -"manifest.json".length)}Profiles/${(root.Pages.Pages[0] ?? "").toUpperCase()}/manifest.json`;
    const pageFile = JSON.parse(strFromU8(files[pagePath] ?? new Uint8Array())) as { Controllers: { Type: string; Actions: Record<string, unknown> | null }[] };
    expect(Object.keys(pageFile.Controllers.find(c => c.Type === "Keypad")?.Actions ?? {})).toHaveLength(15);
    expect(pageFile.Controllers.find(c => c.Type === "Encoder")?.Actions).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
