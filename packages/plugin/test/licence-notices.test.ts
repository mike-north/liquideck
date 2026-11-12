/** Legal notices must travel with both the installed shell and the live deck bundle. */
import { cp, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { strFromU8, unzipSync } from "fflate";
import { expect, it } from "vitest";
import { buildDeck } from "../src/live/build-deck.js";
import type { packDeck as PackDeck } from "../src/pack/pack-deck.js";

const deckModule = new URL("./licence-deck/deck.ts", import.meta.url).pathname;
const notice = "Fixture licence notice: permission to bundle this module is granted.";

it("retains a bundled deck module's licence in the published live build", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "licence-deck-"));
  try {
    const built = await buildDeck({ deckModule, outDir, profileName: "Notice" });
    try {
      const dir = join(built.folder, built.id);
      const files = await readdir(dir);
      const contents = await Promise.all(files.filter((file) => file.endsWith(".js")).map((file) => readFile(join(dir, file), "utf8")));
      expect(contents.some((content) => content.includes(notice))).toBe(true);
    } finally { await built.release(); }
  } finally { await rm(outDir, { recursive: true, force: true }); }
});

it("retains the shell's licence notice inside the installable plugin", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "licence-pack-"));
  const copy = await mkdtemp(join(tmpdir(), "licence-shell-"));
  try {
    await cp(new URL("../dist/", import.meta.url), join(copy, "dist"), { recursive: true });
    await cp(new URL("../package.json", import.meta.url), join(copy, "package.json"));
    await symlink(new URL("../node_modules", import.meta.url).pathname, join(copy, "node_modules"));
    const entry = join(copy, "dist/plugin.js");
    await writeFile(entry, `/*! ${notice} */\n${await readFile(entry, "utf8")}`);
    const imported = await import(/* @vite-ignore */ pathToFileURL(join(copy, "dist/pack/pack-deck.js")).href) as { packDeck: typeof PackDeck };
    const packed = await imported.packDeck({ deckModule, outDir, profileName: "Notice" });
    const zip = unzipSync(new Uint8Array(await readFile(packed.pluginFile)));
    expect(strFromU8(zip["com.liquideck.plugin.sdPlugin/bin/plugin.js"] ?? new Uint8Array()).includes(notice)).toBe(true);
  } finally {
    await rm(copy, { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
  }
});

// Core does not yet bundle the AFM glyph table; enable when that table lands.
it.skip("retains the AFM copyright and licence paragraph in the live build", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "licence-afm-"));
  try {
    const built = await buildDeck({ deckModule, outDir, profileName: "Notice" });
    try {
      const dir = join(built.folder, built.id);
      const files = await readdir(dir);
      const contents = (await Promise.all(files.filter((file) => file.endsWith(".js")).map((file) => readFile(join(dir, file), "utf8")))).join("\n");
      const normalized = contents.replace(/\s*\*\s*/g, " ").replace(/\s+/g, " ");
      expect(normalized.includes("Copyright (c) 1985, 1987, 1989, 1990, 1991, 1992, 1993, 1997 Adobe Systems Incorporated. All Rights Reserved.")).toBe(true);
      expect(normalized.includes("This file and the 14 PostScript(R) AFM files it accompanies may be used, copied, and distributed for any purpose and without charge, with or without modification, provided that all copyright notices are retained; that the AFM files are not distributed without this file; that all modifications to this file or any of the AFM files are prominently noted in the modified file(s); and that this paragraph is not modified. Adobe Systems has no responsibility or obligation to support the use of the AFM files.")).toBe(true);
    } finally { await built.release(); }
  } finally { await rm(outDir, { recursive: true, force: true }); }
});
