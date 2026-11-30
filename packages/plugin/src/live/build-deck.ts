/**
 * Bundle the reloadable unit: the user's deck, core, live world and surface.
 * The describe entry shares the same core so its identity-based deck marker
 * can be read. Describing runs in a disposable worker, never the CLI process.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { Worker } from "node:worker_threads";
import type { DeckDescription } from "@liquideck/core";
import { build, type Plugin } from "esbuild";

import { REQUIRE_SHIM, filesUnder } from "../pack/stage.js";
import { PROTOCOL, profileKeyOf, writeJson, type ProfileKey } from "./live-folder.js";
import { publishBuild } from "./build-storage.js";
import type { readingIdentities } from "./reaction-identity.js";

/** The inputs common to pack and push; the profile name remains part of the key.
 *
 * @internal
 */
export interface DeckBuildOptions {
  /** Absolute path of the user's deck module. */
  readonly deckModule: string;
  /** Output directory whose live child holds the builds. */
  readonly outDir: string;
  /** Name of the installed profile. */
  readonly profileName: string;
}

/** A published build retained for one producer, with the freshly staged description and integrity observation.
 *
 * @internal
 */
export interface DeckBuild {
  /** Absolute live folder embedded into the installed shell. */
  readonly folder: string;
  /** Content hash of code and metadata. */
  readonly id: string;
  /** Description used to generate the profile. */
  readonly deck: DeckDescription;
  /** The profile this build requires. */
  readonly profileKey: ProfileKey;
  /** Whether the published files matched this producer's staged build when published. */
  readonly matchesStaging: boolean;
  /** Release this producer's storage ownership after selection, packing and acknowledgement work ends. Idempotent. */
  readonly release: () => Promise<void>;
}

/** Resolve runtime and deck imports through the project's core, preserving its marker identity. */
function entries(deckModule: string): Plugin {
  const deckDir = dirname(deckModule);
  return {
    name: "deck-entries",
    setup(builder) {
      builder.onResolve({ filter: /^@liquideck\/core(\/.*)?$/ }, (args) => args.resolveDir === deckDir ? undefined : builder.resolve(args.path, { resolveDir: deckDir, kind: args.kind }));
      builder.onResolve({ filter: /^liquideck:describe$/ }, () => ({ path: "describe", namespace: "live" }));
      builder.onLoad({ filter: /.*/, namespace: "live" }, () => ({
        contents: `import deck from ${JSON.stringify(deckModule)}; import { describeDeck } from '@liquideck/core'; import { parentPort } from 'node:worker_threads'; parentPort.postMessage(describeDeck(deck));`,
        loader: "js", resolveDir: deckDir,
      }));
    },
  };
}

/**
 * The `"type"` of the nearest `package.json` at or above a directory, or
 * `undefined` when it has none (a typeless package, or no package). As in
 * Node's package-scope lookup, the search stops at a `node_modules` directory,
 * and a `package.json` that cannot be read as a file (a directory of that
 * name, say) counts as absent.
 */
function packageType(dir: string, cache: Map<string, string | undefined>): string | undefined {
  if (cache.has(dir)) return cache.get(dir);
  let answer: string | undefined;
  if (basename(dir) === "node_modules") {
    answer = undefined;
  } else {
    let text: string | undefined;
    try { text = readFileSync(join(dir, "package.json"), "utf8"); } catch { text = undefined; }
    if (text === undefined) {
      const parent = dirname(dir);
      answer = parent === dir ? undefined : packageType(parent, cache);
    } else {
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { parsed = undefined; } // esbuild reports an invalid package.json itself
      const type = typeof parsed === "object" && parsed !== null && "type" in parsed ? parsed.type : undefined;
      answer = typeof type === "string" ? type : undefined;
    }
  }
  cache.set(dir, answer);
  return answer;
}

/**
 * Whether Node loads a file as CommonJS: `.cjs` always; `.js` by the
 * `"type"` of its nearest `package.json`; and a `.js` in a package with no
 * `"type"` as Node 24 does, by syntax detection, as ES module only when it
 * does not compile as a CommonJS function body (an `import` or `export`
 * statement, `import.meta`). Whatever the declared type, a file that does not
 * compile as a CommonJS body is not one Node can load as CommonJS, so it is
 * never claimed: esbuild bundles it exactly as it would without this plugin.
 *
 * @see https://nodejs.org/api/packages.html#determining-module-system
 * @see https://nodejs.org/api/packages.html#syntax-detection
 */
function loadsAsCommonJs(file: string, source: string, cache: Map<string, string | undefined>): boolean {
  const type = file.endsWith(".cjs") ? "commonjs" : packageType(dirname(file), cache);
  if (type === "module") return false;
  try {
    compileFunction(source.replace(/^#!/, "//"), ["exports", "require", "module", "__filename", "__dirname"]);
    return true;
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

/**
 * Give each CommonJS file in the bundle the `__dirname` and `__filename` Node
 * would give it.
 *
 * The bundle is ESM, where those names do not exist, so a dependency that
 * locates its own files through them (a native helper beside its wrapper, a
 * data file) would throw once bundled. A file Node loads as CommonJS (see
 * `loadsAsCommonJs`) whose text mentions either name has its module body
 * wrapped in a function taking the two names as parameters, as Node's own
 * module wrapper does, called with the absolute directory and path the file
 * was read from on the packing machine. That is where the live build runs;
 * the files stay where the package manager put them. A mention only in a
 * comment or string wraps the file harmlessly.
 *
 * The dependency's text is otherwise untouched: the function opens on line 1
 * and closes on a line added at the end, so every line number is kept, and
 * only columns on line 1 move, by the width of the opening. A leading hashbang
 * becomes a same-length `//` comment, a leading `"use strict"` stays the
 * directive of the function body, and a top-level `return` stays legal.
 * Reassigning a name writes the parameter, as it does under Node. A file that
 * binds a name itself with a top-level `var` is wrapped, as Node does: the
 * `var` redeclares the parameter and keeps its value. A top-level `let`,
 * `const` or `class` of the name makes the body fail to compile, so Node cannot
 * load the file; it is left as it is, and the bundle is no worse than without
 * this plugin. A binding
 * inside a function is that function's own. Under the wrapper, `arguments` is
 * the wrapper's two values rather than Node's five, and `this` is the same
 * `exports`. ES modules are untouched, as Node leaves the names
 * undefined there, and their `import.meta.url`-derived paths are not
 * rewritten: they resolve against the bundle. A dependency whose file is
 * missing fails in its own read with the real path in the error.
 */
function withModuleLocation(file: string, source: string, types: Map<string, string | undefined>): string | undefined {
  if (!/\.c?js$/.test(file) || !/\b__(?:dirname|filename)\b/.test(source) || !loadsAsCommonJs(file, source, types)) return undefined;
  return `(function (__dirname, __filename) {${source.replace(/^#!/, "//")}\n}).call(this, ${JSON.stringify(dirname(file))}, ${JSON.stringify(file)});\n`;
}

/** Compose source annotations with CommonJS location preservation before esbuild lowers either. */
function deckSources(identities: ReturnType<typeof readingIdentities> | undefined): Plugin {
  const types = new Map<string, string | undefined>();
  return {
    name: "deck-sources",
    setup(builder) {
      builder.onLoad({ filter: /\.[cm]?[jt]sx?$/, namespace: "file" }, async (args) => {
        const source = await readFile(args.path, "utf8");
        // Missing metadata is deliberately conservative: core will start
        // that reading fresh. Analysis cannot prevent ordinary bundling.
        let stamped: string | undefined;
        try { stamped = identities?.stamp(args.path); }
        catch { stamped = undefined; }
        const wrapped = withModuleLocation(args.path, stamped ?? source, types);
        const contents = wrapped ?? stamped;
        if (contents === undefined) return undefined;
        const loader = args.path.endsWith(".tsx") ? "tsx" : /\.[cm]?ts$/.test(args.path) ? "ts" : args.path.endsWith(".jsx") ? "jsx" : "js";
        return { contents, loader, resolveDir: dirname(args.path) };
      });
    },
  };
}

/** Describe without leaking top-level timers or module caches into pack/push. */
function describe(path: string): Promise<DeckDescription> {
  return new Promise((resolveDescription, reject) => {
    const worker = new Worker(path);
    let received = false;
    const timeout = setTimeout(() => { void worker.terminate(); reject(new Error("The deck did not describe itself within 10 seconds.")); }, 10_000);
    worker.once("error", (error: Error) => { clearTimeout(timeout); reject(error); });
    worker.once("message", (description: DeckDescription) => {
      received = true;
      clearTimeout(timeout);
      void worker.terminate().then(() => { resolveDescription(description); }, reject);
    });
    worker.once("exit", (code) => { if (!received && code !== 0) { clearTimeout(timeout); reject(new Error(`The describing worker exited ${String(code)}.`)); } });
  });
}

/** Staging cleanup must release a publication if its failure prevents the producer from receiving the ownership handle. */
async function discardStaging(staging: string, release: (() => Promise<void>) | undefined): Promise<void> {
  try { await rm(staging, { recursive: true, force: true }); }
  catch (error) { await release?.(); throw error; }
}

/** Publish a deterministic build and report whether any reused directory matches the staged output.
 *
 * @param options - The user's module, output directory and profile name.
 * @returns The publication, its integrity observation and profile description, and producer ownership to release after use.
 * @throws Error when bundling or describing the deck fails, or the deck has no pages.
 *
 * @internal
 */
export async function buildDeck(options: DeckBuildOptions): Promise<DeckBuild> {
  const folder = resolve(options.outDir, "live");
  await mkdir(folder, { recursive: true });
  const staging = await mkdtemp(join(folder, ".build-"));
  let release: (() => Promise<void>) | undefined;
  try {
    await writeFile(join(staging, "package.json"), JSON.stringify({ type: "module" }));
    let identities: ReturnType<typeof readingIdentities> | undefined;
    try {
      const analysis = await import("./reaction-identity.js");
      identities = analysis.readingIdentities(options.deckModule);
    } catch {
      // The compiler is optional for continuity, not for building a valid deck.
      identities = undefined;
    }
    await build({
      entryPoints: [
        { in: fileURLToPath(new URL("./deck-worker.js", import.meta.url)), out: "worker" },
        { in: options.deckModule, out: "deck" },
        { in: "liquideck:describe", out: "describe" },
      ],
      outdir: staging, bundle: true, splitting: true, platform: "node", format: "esm", target: "node24",
      jsx: "automatic", jsxImportSource: "@liquideck/core", banner: { js: REQUIRE_SHIM }, legalComments: "eof", logLevel: "silent",
      define: { __LIQUIDECK_REQUIRE_READING_IDENTITY__: "true" },
      plugins: [entries(options.deckModule), deckSources(identities)],
    });
    const deck = await describe(join(staging, "describe.js"));
    await rm(join(staging, "describe.js"));
    const profileKey = profileKeyOf(deck, options.profileName);
    await writeJson(join(staging, "build.json"), { protocol: PROTOCOL, profileKey });
    const hash = createHash("sha256");
    for (const file of (await filesUnder(staging)).sort()) { hash.update(file); hash.update(await readFile(join(staging, file))); }
    const id = hash.digest("hex");
    const publication = await publishBuild(folder, staging, id);
    release = publication.release;
    return { folder, id, deck, profileKey, ...publication };
  } finally { await discardStaging(staging, release); }
}
