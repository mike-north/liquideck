/**
 * A bundled CommonJS dependency finds the files beside it through
 * `__dirname` and `__filename`, as it does unbundled. The bundle is ESM, where
 * those names do not exist, so the packer must supply each module's own.
 *
 * Regression: a dependency that located its files through `__dirname` threw
 * `ReferenceError: __dirname is not defined` once packed.
 *
 * @see https://nodejs.org/api/modules.html#__dirname
 * @see https://nodejs.org/api/packages.html#determining-module-system
 * @see https://nodejs.org/api/packages.html#syntax-detection
 * @see https://esbuild.github.io/api/#platform
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildDeck } from "../src/live/build-deck.js";
import { useTemporaryHome } from "./temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

const execFileAsync = promisify(execFile);

const fixture = (name: string): string => isAbsolute(name) ? name : fileURLToPath(new URL(`./dirname-deck/${name}`, import.meta.url));

/**
 * Build a deck whose only job is to import one fixture dependency, and
 * return the `value` that dependency exports once the built deck is loaded.
 * The deck sits in the fixture tree so it resolves core as a user's deck does.
 */
async function valueFrom(dependency: string, outDir: string): Promise<unknown> {
  const dir = await mkdtemp(join(fixture(""), ".probe-"));
  try {
    const deckModule = join(dir, "deck.ts");
    await writeFile(deckModule, `import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page } from "@liquideck/core";
// @ts-expect-error The fixture dependency has no types.
import * as dependency from ${JSON.stringify(fixture(dependency))};
export const marker = { value: (dependency as unknown as { value?: unknown }).value ?? (globalThis as { dirnameProbe?: unknown }).dirnameProbe };
const label = key({ read: () => "x", show: (text: string) => ({ type: "text", x: 72, y: 72, children: [text] }) });
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, label)])] });
`);
    const built = await buildDeck({ deckModule, outDir, profileName: "x" });
    try {
      // A real Node process: the test runner injects its own __dirname into modules it imports.
      const program = `import(${JSON.stringify(pathToFileURL(join(built.folder, built.id, "deck.js")).href)}).then((m) => { console.log(JSON.stringify(m.marker.value)); });`;
      const { stdout } = await execFileAsync(process.execPath, ["--input-type=module", "-e", program]);
      return JSON.parse(stdout) as unknown;
    } finally { await built.release(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
}

describe("a bundled dependency's __dirname and __filename", () => {
  let outDir: string;
  beforeEach(async () => { outDir = await mkdtemp(join(tmpdir(), "liquideck-dirname-")); });
  afterEach(async () => { await rm(outDir, { recursive: true, force: true }); });

  it("reads the file beside its own source, and sees its own __filename", async () => {
    const built = await buildDeck({ deckModule: fixture("deck.ts"), outDir, profileName: "x" });
    try {
      const loaded = (await import(pathToFileURL(join(built.folder, built.id, "deck.js")).href)) as { marker: { beside: string; ownPath: string } };
      expect(loaded.marker.beside).toBe("sentinel-beside-the-dependency");
      expect(loaded.marker.ownPath).toBe(fixture("vendor/reader.cjs"));
    } finally { await built.release(); }
  });

  it("gives a hashbang dependency its __dirname without moving the hashbang off line 1", async () => {
    expect(await valueFrom("vendor-hashbang/reader.cjs", outDir)).toBe(fixture("vendor-hashbang"));
  });

  it("keeps a leading \"use strict\" a directive, so the module stays strict", async () => {
    expect(await valueFrom("vendor-strict/reader.cjs", outDir)).toBe("undefined");
  });

  it("keeps a top-level var that redeclares __dirname holding Node's value, as Node does", async () => {
    expect(await valueFrom("vendor-own-binding/var.cjs", outDir)).toBe(fixture("vendor-own-binding"));
  });

  it("leaves a .cjs that declares its own __dirname unwrapped, as main does: Node cannot load it, and the bundle is no worse", async () => {
    // Regression: wrapping it failed a build that bundled fine before ("__dirname has already been declared").
    expect(await valueFrom("vendor-lexical/reader.cjs", outDir)).toBe("own");
  });

  it("leaves ESM syntax under a type: commonjs scope unwrapped, as main does", async () => {
    // Regression: wrapping turned its top-level export into one inside a function ('Unexpected "export"').
    expect(await valueFrom("vendor-commonjs-esm/reader.js", outDir)).toBe("esm");
  });

  it("gives top-level arguments the wrapper's two values, which pins a non-arrow wrapper", async () => {
    expect(await valueFrom("vendor-arguments/reader.cjs", outDir)).toBe("2,string,string");
  });

  describe("a project's package scope stops at node_modules, as Node's does", () => {
    let project: string;
    beforeEach(async () => { project = await realpath(await mkdtemp(join(tmpdir(), "liquideck-scope-"))); });
    afterEach(async () => { await rm(project, { recursive: true, force: true }); });

    it("treats a file in a package with no package.json as CommonJS even in a type: module project", async () => {
      const dep = join(project, "node_modules/dep");
      await mkdir(dep, { recursive: true });
      await writeFile(join(project, "package.json"), JSON.stringify({ type: "module" }));
      await writeFile(join(dep, "side.js"), "globalThis.dirnameProbe = __dirname;\n");
      expect(await valueFrom(join(dep, "side.js"), outDir)).toBe(dep);
    });

    it("skips a directory named package.json instead of failing the build, as Node does", async () => {
      await mkdir(join(project, "package.json"), { recursive: true });
      await writeFile(join(project, "reader.js"), "globalThis.dirnameProbe = __dirname;\n");
      expect(await valueFrom(join(project, "reader.js"), outDir)).toBe(project);
    });
  });

  it("leaves a name bound inside a function to that function", async () => {
    expect(await valueFrom("vendor-own-binding/nested.cjs", outDir)).toBe("own");
  });

  it("treats a .js in a type: commonjs package as CommonJS", async () => {
    expect(await valueFrom("vendor-type-commonjs/reader.js", outDir)).toBe(fixture("vendor-type-commonjs"));
  });

  it("closes the wrapper after a last line that is a comment with no newline", async () => {
    expect(await valueFrom("vendor-trailing-comment/reader.cjs", outDir)).toBe(fixture("vendor-trailing-comment"));
  });

  it("keeps top-level this as exports", async () => {
    expect(await valueFrom("vendor-this/reader.cjs", outDir)).toBe("true,string");
  });

  it("keeps a top-level return legal", async () => {
    expect(await valueFrom("vendor-this/return.cjs", outDir)).toBe(fixture("vendor-this"));
  });

  it("keeps a hashbang dependency's later lines where they were", async () => {
    const failure = await valueFrom("vendor-hashbang-lines/reader.cjs", outDir).then(() => "", (error: unknown) => String(error));
    expect(failure).toMatch(/vendor-hashbang-lines[\\/]reader\.cjs:4:/);
  });

  it("treats a typeless .js that redeclares a wrapper variable as ESM, as Node 24 does", async () => {
    expect(await valueFrom("vendor-typeless-redeclare/reader.js", outDir)).toBe("undefined");
  });

  it("builds an ESM dependency that imports a binding named __dirname, using that binding", async () => {
    expect(await valueFrom("vendor-esm-import/reader.js", outDir)).toBe("from-the-paths-module");
  });

  it("leaves __dirname undefined for ESM, as Node does", async () => {
    expect(await valueFrom("vendor-esm-typeof/reader.js", outDir)).toBe("undefined");
  });

  it("treats a .js file in a package with no type as CommonJS", async () => {
    expect(await valueFrom("vendor-js-cjs/reader.js", outDir)).toBe(fixture("vendor-js-cjs/reader.js"));
  });

  it("leaves a .js under a type: module package alone when nothing in its syntax says ESM", async () => {
    expect(await valueFrom("vendor-esm-banner/reader.js", outDir)).toBe("undefined");
  });

  it("finds the type: module package.json above a file in a subdirectory with none of its own", async () => {
    expect(await valueFrom("vendor-esm-banner/lib/esm/reader.js", outDir)).toBe("undefined");
  });

  it("treats a typeless-package .js with ESM syntax as ESM, as Node 24 does", async () => {
    expect(await valueFrom("vendor-esm-typeless/reader.js", outDir)).toBe("aesm-branch");
  });

  it("treats CommonJS that merely looks like ESM (object keys, comment, template) as CommonJS", async () => {
    expect(await valueFrom("vendor-cjs-lookalike/reader.js", outDir)).toBe(`${fixture("vendor-cjs-lookalike")}95${String("\nexport default 1;".length)}`);
  });

  it("treats a .cjs line starting with a dynamic import as CommonJS", async () => {
    expect(await valueFrom("vendor-cjs-lookalike/dynamic.cjs", outDir)).toBe(`function,${fixture("vendor-cjs-lookalike")}`);
  });

  it("reports a syntax error in a rewritten dependency at the dependency's own location", async () => {
    const failure = await valueFrom("vendor-syntax-error/reader.cjs", outDir).then(() => "", (error: unknown) => String(error));
    expect(failure).toMatch(/vendor-syntax-error[\\/]reader\.cjs:3:/);
    expect(failure).not.toContain("module-location");
  });

  it("keeps a rewritten dependency's line numbers in build errors", async () => {
    const failure = await valueFrom("vendor-unresolved/reader.cjs", outDir).then(() => "", (error: unknown) => String(error));
    expect(failure).toMatch(/vendor-unresolved[\\/]reader\.cjs:8:/);
  });

  it("leaves the newlines inside a multi-line template literal as written", async () => {
    expect(await valueFrom("vendor-template/reader.cjs", outDir)).toBe("anb\ncnd|string");
  });

  it("lets a dependency reassign __dirname and reads the new value afterwards", async () => {
    expect(await valueFrom("vendor-assign/reader.cjs", outDir)).toBe(dirname(fixture("vendor-assign")));
  });

  it("lets a dependency write __dirname without ever reading it", async () => {
    expect(await valueFrom("vendor-assign/write-only.cjs", outDir)).toBe("no-throw");
  });

  it("reports a build error in a one-line minified dependency on line 1", async () => {
    const failure = await valueFrom("vendor-minified/reader.cjs", outDir).then(() => "", (error: unknown) => String(error));
    expect(failure).toMatch(/vendor-minified[\\/]reader\.cjs:1:/);
  });

  it("keeps line numbers for a file whose statements share lines", async () => {
    const failure = await valueFrom("vendor-reflow/reader.cjs", outDir).then(() => "", (error: unknown) => String(error));
    expect(failure).toMatch(/vendor-reflow[\\/]reader\.cjs:4:/);
  });

  it("fails naming the missing file when the file beside the dependency is absent", async () => {
    // The describing worker evaluates the deck, so the failure surfaces from the build.
    await expect(buildDeck({ deckModule: fixture("missing-deck.ts"), outDir, profileName: "x" })).rejects.toThrow(/ENOENT.*vendor-missing[\\/]absent\.txt/);
  });
});
