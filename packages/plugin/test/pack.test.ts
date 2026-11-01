/**
 * The pack step, run for real against the sample user project: it writes an
 * installable `.streamDeckPlugin` whose folder holds the manifest, the
 * images it names, and a runnable layout bundle, plus the matching
 * `.streamDeckProfile`. Needs the workspace built first, like every test
 * that resolves a workspace package through `dist`.
 *
 * @see https://docs.elgato.com/streamdeck/sdk/references/manifest
 */
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { manifestVersion } from "../src/manifest.js";
import { pack } from "../src/pack/pack.js";
import type { PackResult } from "../src/pack/pack.js";

const SAMPLE_LAYOUT = new URL("../../../examples/sample-deck/src/layout.ts", import.meta.url).pathname;

describe("pack", () => {
  let outDir: string;
  let result: PackResult;
  /** Whole seconds since the Unix epoch when the pack started, the floor of its default build number. */
  let packedAt: number;

  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), "liquideck-pack-"));
    packedAt = Math.floor(Date.now() / 1000);
    result = await pack({ layoutModule: SAMPLE_LAYOUT, outDir, profileName: "Sample deck" });
  }, 60_000);

  afterAll(async () => {
    await rm(outDir, { recursive: true, force: true });
  });

  it("writes the plugin and the profile into the output directory", async () => {
    expect(result.pluginFile).toBe(join(outDir, "com.liquideck.plugin.streamDeckPlugin"));
    expect(result.profileFile).toBe(join(outDir, "Sample deck.streamDeckProfile"));
    expect((await stat(result.pluginFile)).size).toBeGreaterThan(0);
    expect((await stat(result.profileFile)).size).toBeGreaterThan(0);
  });

  it("zips the .sdPlugin folder as the root entry, with every file the manifest names", async () => {
    const files = Object.keys(unzipSync(new Uint8Array(await readFile(result.pluginFile)))).sort();
    expect(files).toEqual(
      [
        "com.liquideck.plugin.sdPlugin/manifest.json",
        "com.liquideck.plugin.sdPlugin/bin/package.json",
        "com.liquideck.plugin.sdPlugin/bin/plugin.js",
        "com.liquideck.plugin.sdPlugin/bin/layout.js",
        "com.liquideck.plugin.sdPlugin/imgs/plugin.png",
        "com.liquideck.plugin.sdPlugin/imgs/plugin@2x.png",
        "com.liquideck.plugin.sdPlugin/imgs/category.svg",
        "com.liquideck.plugin.sdPlugin/imgs/key.svg",
      ].sort(),
    );
  });

  it("writes a manifest with the package's version and the pack time as its build number, Node 24 and one keypad action", async () => {
    const manifest = JSON.parse(await readFile(join(result.stageDir, "manifest.json"), "utf8")) as Record<string, unknown>;
    const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    // The default build number is the pack time in whole seconds, so a later
    // pack always carries a higher version and the app offers to update.
    const build = Number(String(manifest["Version"]).split(".")[3]);
    expect(build).toBeGreaterThanOrEqual(packedAt);
    expect(build).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    expect(manifest["Version"]).toBe(manifestVersion(packageJson.version, build));
    expect(manifest["UUID"]).toBe("com.liquideck.plugin");
    expect(manifest["CodePath"]).toBe("bin/plugin.js");
    expect(manifest["Nodejs"]).toEqual({ Version: "24" });
    expect(manifest["SDKVersion"]).toBe(3);
    expect(manifest["Actions"]).toEqual([
      expect.objectContaining({ UUID: "com.liquideck.plugin.key", Controllers: ["Keypad"], States: [{ Image: "imgs/key" }] }),
    ]);
  });

  it("writes a PNG plugin icon", async () => {
    const png = await readFile(join(result.stageDir, "imgs", "plugin.png"));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("bundles the sample layout, source bindings included, so the plugin can import it beside itself", async () => {
    const loaded = (await import(pathToFileURL(join(result.stageDir, "bin", "layout.js")).href)) as { default: unknown };
    expect(loaded.default).toMatchObject({
      device: 13,
      keys: [
        { slot: { row: 0, column: 0 } },
        { slot: { row: 0, column: 1 } },
        { slot: { row: 0, column: 2 } },
        { slot: { row: 0, column: 3 }, button: { accepts: { overdue: "integer" } }, source: { name: "task-counts" } },
        { slot: { row: 1, column: 4 } },
        { slot: { row: 1, column: 5 } },
        { slot: { row: 1, column: 6 } },
      ],
    });
  });

  it("bundles the runtime with the Elgato SDK inlined and the layout left as a sibling import", async () => {
    const runtime = await readFile(join(result.stageDir, "bin", "plugin.js"), "utf8");
    expect(runtime).not.toMatch(/from\s+["']@elgato\/streamdeck["']/);
    expect(runtime).toContain("./layout.js");
  });

  it("writes a profile that places the plugin's key action on the counter's key", async () => {
    const files = unzipSync(new Uint8Array(await readFile(result.profileFile)));
    const pagePath = Object.keys(files).find((path) => /\.sdProfile\/Profiles\/[^/]+\/manifest\.json$/.test(path) && new TextDecoder().decode(files[path]).includes('"0,0"'));
    expect(pagePath).toBeDefined();
    const page = JSON.parse(new TextDecoder().decode(files[pagePath ?? ""])) as { Controllers: { Actions: Record<string, { UUID: string }> | null }[] };
    expect(page.Controllers[0]?.Actions?.["0,0"]?.UUID).toBe("com.liquideck.plugin.key");
  });
});
