/**
 * A stored secret never ends up in the packed plugin. A deck whose source
 * declares a secret is packed while that secret is stored, in a temporary
 * home folder standing in for the user's; the sentinel value then appears
 * in no file the pack wrote: not in the staged `.sdPlugin` folder, not in
 * any entry of the `.streamDeckPlugin` zip or its bytes, and not in the
 * profile. Needs the workspace built first, like every pack test.
 */
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { userSecrets } from "@liquideck/secrets";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { packDeck } from "../src/pack/pack-deck.js";
import type { PackDeckResult } from "../src/pack/pack-deck.js";
import { storeSecret } from "./store-secret.js";

const SECRET_DECK = fileURLToPath(new URL("./secret-deck/deck.ts", import.meta.url));

/** A value no real secret looks like, and no file can already hold. */
const SENTINEL = "sentinel-3b6f-not-a-real-key";

describe("pack, with the secret a source declares stored", () => {
  const realHome = process.env["HOME"];
  let home: string;
  let outDir: string;
  let result: PackDeckResult;
  /** Only successfully created roots belong to this suite. */
  const roots: string[] = [];

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "liquideck-home-"));
    roots.push(home);
    outDir = await mkdtemp(join(tmpdir(), "liquideck-pack-"));
    roots.push(outDir);
    process.env["HOME"] = home;
    // Nothing may be stored unless the home folder is the temporary one.
    expect(homedir()).toBe(home);
    await storeSecret(home, "mactsApiKey", SENTINEL);
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe(SENTINEL);
    result = await packDeck({ deckModule: SECRET_DECK, outDir, profileName: "Secret deck", build: 1 });
  }, 60_000);

  afterAll(async () => {
    process.env["HOME"] = realHome;
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it("writes the value into no file it staged or wrote", async () => {
    const entries = await readdir(outDir, { recursive: true, withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
    expect(files).toContain(result.pluginFile);
    expect(files).toContain(join(result.stageDir, `${result.profilePath}.streamDeckProfile`));
    for (const file of files) {
      expect((await readFile(file)).includes(SENTINEL), file).toBe(false);
    }
  });

  it("puts the value in no entry of the plugin the app installs", async () => {
    const zipped = unzipSync(new Uint8Array(await readFile(result.pluginFile)));
    expect(Object.keys(zipped)).toContain("com.liquideck.plugin.sdPlugin/bin/live.json");
    for (const [path, bytes] of Object.entries(zipped)) {
      expect(strFromU8(bytes, true).includes(SENTINEL), path).toBe(false);
    }
  });

  it("bundles the source's declaration, so the plugin knows which secret to read", async () => {
    // The deck's own code lands in the chunk the deck and the describing entry shared, so the whole bundle is searched.
    const live = join(outDir, "live");
    const id = (await readFile(join(live, "current"), "utf8")).trim();
    const bin = join(live, id);
    const bundled = await Promise.all((await readdir(bin)).filter((name) => name.endsWith(".js")).map((name) => readFile(join(bin, name), "utf8")));
    expect(bundled.some((code) => code.includes("mactsApiKey"))).toBe(true);
  });
});
