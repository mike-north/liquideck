/**
 * Exercise the simulator's browser transforms with a synthetic project. Only
 * the transformed stand-ins and the small modules below are ever evaluated.
 */
import { Buffer } from "node:buffer";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { STREAM_DECK_PLUS_XL, action, defineActions, defineDeck, defineSource, liveWorld, mountDeck, noSecrets, page } from "@liquideck/core";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { startDevServer } from "../src/dev-server.js";
import { withTemporaryProject } from "./temporary-project.js";

/** A native-looking dependency that performs import-time setup before exposing its operations. */
const SYNTHETIC_NATIVE = `
import { execFile } from "node:child_process";
import { readFile, watch } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { completeTask, queryTasks } from "@ofocus/sdk";

export const folder = join(homedir(), "preview", "notes");
const run = promisify(execFile);
export const command = () => run("simulator-fixture-command");
export const commandWithCallback = () => new Promise(resolve => {
  execFile("simulator-fixture-command", [], {}, (error, stdout, stderr) => resolve([error.message, stdout, stderr]));
});
export const read = () => readFile(folder);
export const changes = () => watch(folder);
export const query = () => queryTasks({});
export const complete = () => completeTask("fixture-task");
`;

/** Give each inspected module a URL for Node's ESM loader. */
function moduleUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
}

/** Install a synthetic SDK with the same unsupported native import as the real package. */
async function installOmniFocusSdk(project: string): Promise<void> {
  const sdk = join(project, "node_modules", "@ofocus", "sdk");
  await mkdir(sdk, { recursive: true });
  await writeFile(join(sdk, "package.json"), '{"name":"@ofocus/sdk","type":"module","exports":"./index.js"}');
  await writeFile(join(sdk, "index.js"), 'import { resolve } from "node:path";\nexport const queryTasks = () => resolve("installed-sdk");');
}

/** Refuse module-loading syntax before a stand-in can reach Node's ESM loader. */
function standInUrl(source: string): string {
  const file = ts.createSourceFile("stand-in.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  function check(node: ts.Node): void {
    if (
      ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) ||
      (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) ||
      (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) ||
      ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
        (node.text === "require" || node.text === "getBuiltinModule"))
    ) {
      throw new Error("A preview stand-in must be self-contained.");
    }
    ts.forEachChild(node, check);
  }
  check(file);
  return moduleUrl(source);
}

/** Operations exposed by the synthetic module after its browser imports resolve. */
interface IFixtureOperations {
  readonly folder: string;
  command(): Promise<unknown>;
  commandWithCallback(): Promise<unknown>;
  read(): Promise<unknown>;
  changes(): unknown;
  query(): Promise<unknown>;
  complete(): Promise<unknown>;
}

/** Read transformed JavaScript through the same URL a preview tab requests. */
async function servedModule(origin: string | undefined, path: string): Promise<string> {
  if (origin === undefined) throw new Error("The preview listener has no URL.");
  const response = await fetch(new URL(path, origin));
  const body = await response.text();
  expect(response.status, body).toBe(200);
  return body;
}

/** Evaluate only this fixture and the stand-ins selected by the browser transform. */
async function evaluatedFixture(origin: string | undefined, source: string): Promise<IFixtureOperations> {
  let code = source;
  // The fixture has six static named imports, all of which must be stand-ins.
  const imports = [...code.matchAll(/ from "([^"]+)";/g)];
  expect(imports, source.split("//# sourceMappingURL=")[0]).toHaveLength(6);
  for (const [, specifier] of imports) {
    if (specifier === undefined) throw new Error("A fixture import has no specifier.");
    expect(specifier).toMatch(/^\/@id\//);
    expect(specifier).not.toContain("__vite-browser-external");
    const stub = await servedModule(origin, specifier);
    code = code.replace(JSON.stringify(specifier), JSON.stringify(standInUrl(stub)));
  }
  return await import(/* @vite-ignore */ moduleUrl(code)) as IFixtureOperations;
}

/**
 * Link only the inspected browser module. An optimized unused import may
 * have been folded into the entry, leaving no import to resolve.
 */
async function evaluatedCompatibilityFixture<T>(origin: string | undefined, source: string): Promise<T> {
  const [statement, specifier] = /^import (?:.* from )?"([^"]+)";$/m.exec(source) ?? [];
  if (statement === undefined || specifier === undefined) {
    return await import(/* @vite-ignore */ standInUrl(source)) as T;
  }
  expect(specifier).toMatch(/^\/@(?:id|fs)\//);
  standInUrl(source.replace(statement, ""));
  const dependency = standInUrl(await servedModule(origin, specifier));
  return await import(/* @vite-ignore */ moduleUrl(source.replace(JSON.stringify(specifier), JSON.stringify(dependency)))) as T;
}

/** Serve a synthetic source file directly or through Vite's dependency optimizer. */
async function withEntry(
  source: string,
  check: (entry: string, origin: string | undefined) => Promise<void>,
  setup?: (project: string) => Promise<void>,
  route: "direct" | "prebundled" = "direct",
): Promise<void> {
  await withTemporaryProject(async (project) => {
    const deckModule = join(project, "deck.ts");
    if (route === "prebundled") {
      const dependency = join(project, "node_modules", "fixture-native-compatibility");
      await mkdir(dependency, { recursive: true });
      await writeFile(join(dependency, "package.json"), '{"name":"fixture-native-compatibility","type":"module","exports":"./index.js"}');
      await writeFile(join(dependency, "index.js"), source);
    }
    await setup?.(project);
    await writeFile(deckModule, route === "direct" ? source : 'export * from "fixture-native-compatibility";');
    const server = await startDevServer({ deckModule, secretStore: noSecrets, open: false, port: 0 });
    try {
      const origin = server.resolvedUrls?.local[0];
      const deck = await servedModule(origin, `/@fs${deckModule}`);
      if (route === "direct") {
        await check(deck, origin);
      } else {
        const specifier = /from "([^"]+)"/.exec(deck)?.[1] ?? "";
        expect(specifier).toContain("/.vite/deps/fixture-native-compatibility.js");
        await check(await servedModule(origin, specifier), origin);
      }
    } finally {
      await server.close();
    }
  });
}

describe("browser preview modules", () => {
  it.each([
    'import "node:util";',
    'export { inspect } from "node:util";',
    'const load = () => import("node:util");',
    'const load = () => require("node:util");',
    'const load = () => globalThis["require"]("node:util");',
    'const load = () => process.getBuiltinModule("node:util");',
  ])("refuses to load a stand-in with a dependency: %s", (body) => {
    expect(() => standInUrl(body)).toThrow(/stand-in must be self-contained/);
  });

  it("allows import-time setup and fails every operation that needs the Mac", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      await writeFile(deckModule, SYNTHETIC_NATIVE);
      const server = await startDevServer({ deckModule, secretStore: noSecrets, open: false, port: 0 });
      try {
        const origin = server.resolvedUrls?.local[0];
        const preview = await evaluatedFixture(origin, await servedModule(origin, `/@fs${deckModule}`));
        expect(preview.folder).toMatch(/^\/.+\/preview\/notes$/);
        expect(preview.folder).not.toContain(process.env["HOME"]);
        await expect(preview.command()).rejects.toThrow(/node:child_process/);
        await expect(preview.commandWithCallback()).resolves.toEqual([
          "node:child_process.execFile is unavailable in the simulator preview.", "", "",
        ]);
        await expect(preview.read()).rejects.toThrow(/node:fs\/promises/);
        expect(() => preview.changes()).toThrow(/node:fs\/promises/);
        await expect(preview.query()).rejects.toThrow("@ofocus/sdk");
        await expect(preview.complete()).rejects.toThrow("@ofocus/sdk");

        // The live world receives the same failures as any unavailable source or failed run.
        const tasks = defineSource({ name: "previewTasks", shape: { n: "integer" }, fetch: async () => {
          await preview.query();
          return { n: 0 };
        } });
        const { finish } = defineActions({ finish: action(async () => { await preview.complete(); }) });
        const logged: string[] = [];
        const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("fixture", [])] }), {
          at: new Date(), world: liveWorld({ secrets: noSecrets }), log: (line) => logged.push(line),
        });
        try {
          running.read(tasks);
          running.perform(finish());
          await vi.waitFor(() => {
            expect(running.read(tasks)).toMatchObject({ value: undefined, stale: true });
            expect(logged).toContain("finish failed: @ofocus/sdk.completeTask is unavailable in the simulator preview.");
          });
        } finally {
          running.stop();
        }
      } finally {
        await server.close();
      }
    });
  });

  it("starts when the deck is named without its extension", async () => {
    await withTemporaryProject(async (project) => {
      await writeFile(join(project, "deck.ts"), "export const ready = true;");
      const server = await startDevServer({ deckModule: join(project, "deck"), secretStore: noSecrets, open: false, port: 0 });
      try {
        const origin = server.resolvedUrls?.local[0];
        await expect(servedModule(origin, `/@fs${join(project, "deck.ts")}`)).resolves.toContain("ready");
      } finally {
        await server.close();
      }
    });
  });

  it("loads an optimized browser export alongside an unused server helper", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      const dependency = join(project, "node_modules", "fixture-shared-dependency");
      await mkdir(dependency, { recursive: true });
      await writeFile(join(dependency, "package.json"), '{"name":"fixture-shared-dependency","type":"module","exports":"./index.js"}');
      // Vite must be able to link the whole dependency even though the deck
      // uses only the browser export and never calls the server helper.
      await writeFile(join(dependency, "index.js"), `
        import { stat } from "node:fs/promises";
        export const ready = "Ready";
        export const inspectFile = () => stat("fixture");
      `);
      await writeFile(deckModule, 'export { ready } from "fixture-shared-dependency";');
      const server = await startDevServer({ deckModule, secretStore: noSecrets, open: false, port: 0 });
      try {
        const origin = server.resolvedUrls?.local[0];
        const deck = await servedModule(origin, `/@fs${deckModule}`);
        const specifier = /from "([^"]+)"/.exec(deck)?.[1] ?? "";
        expect(specifier).toContain("/.vite/deps/fixture-shared-dependency.js");
        const fixture = await evaluatedCompatibilityFixture<{ ready: string }>(origin, await servedModule(origin, specifier));
        expect(fixture.ready).toBe("Ready");
      } finally {
        await server.close();
      }
    });
  });

  it("uses the project's browser mapping for OmniFocus during initialization", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      // The adapter is a deliberate browser implementation, even when the
      // Node package is installed alongside it.
      await installOmniFocusSdk(project);
      await writeFile(join(project, "package.json"), '{"type":"module","browser":{"@ofocus/sdk":"./browser-sdk.js"}}');
      await writeFile(join(project, "browser-sdk.js"), 'export const queryTasks = async () => "browser fixture data";');
      await writeFile(deckModule, 'import { queryTasks } from "@ofocus/sdk";\nexport const tasks = await queryTasks();');
      const server = await startDevServer({ deckModule, secretStore: noSecrets, open: false, port: 0 });
      try {
        const origin = server.resolvedUrls?.local[0];
        const fixture = await evaluatedCompatibilityFixture<{ tasks: string }>(origin, await servedModule(origin, `/@fs${deckModule}`));
        expect(fixture.tasks).toBe("browser fixture data");
      } finally {
        await server.close();
      }
    });
  });

  it("loads a browser package even when its bare name is a Node built-in", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      const dependency = join(project, "node_modules", "events");
      const consumer = join(project, "node_modules", "fixture-events-consumer");
      await mkdir(dependency, { recursive: true });
      await mkdir(consumer, { recursive: true });
      await writeFile(join(dependency, "package.json"), '{"name":"events","type":"module","exports":{"browser":"./browser.js"}}');
      await writeFile(join(dependency, "browser.js"), 'export const EventEmitter = "fixture browser events";');
      await writeFile(join(consumer, "package.json"), '{"name":"fixture-events-consumer","type":"module","exports":"./index.js"}');
      await writeFile(join(consumer, "index.js"), 'export { EventEmitter } from "events";');
      await writeFile(deckModule, 'export { EventEmitter } from "events";\nexport { EventEmitter as Nested } from "fixture-events-consumer";');
      const server = await startDevServer({ deckModule, secretStore: noSecrets, open: false, port: 0 });
      try {
        const origin = server.resolvedUrls?.local[0];
        const deck = await servedModule(origin, `/@fs${deckModule}`);
        const [direct = "", nested = ""] = [...deck.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
        expect(direct).toContain("/.vite/deps/events.js");
        expect(nested).toContain("/.vite/deps/fixture-events-consumer.js");
        for (const entry of [direct, nested]) {
          const optimized = await servedModule(origin, entry);
          expect(optimized).toContain("EventEmitter");
          // Vite may put the implementation in a chunk shared by both entries.
          const chunk = /from "(\/[^"]+)"/.exec(optimized)?.[1];
          const implementation = chunk === undefined ? optimized : await servedModule(origin, chunk);
          expect(implementation).toContain("fixture browser events");
        }
      } finally {
        await server.close();
      }
    });
  });

  it("honors a package's browser mapping in direct transforms and prebundling", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      const dependency = join(project, "node_modules", "fixture-browser-mapping");
      const entry = join(dependency, "index.js");
      await mkdir(dependency, { recursive: true });
      await writeFile(join(dependency, "package.json"), JSON.stringify({
        name: "fixture-browser-mapping", type: "module", exports: "./index.js", browser: { path: "./browser-path.js" },
      }));
      await writeFile(join(dependency, "browser-path.js"), 'export const basename = () => "fixture browser path";');
      await writeFile(entry, 'export { basename } from "path";');
      await writeFile(deckModule, 'export { basename } from "fixture-browser-mapping";');
      const server = await startDevServer({ deckModule, secretStore: noSecrets, open: false, port: 0 });
      try {
        const origin = server.resolvedUrls?.local[0];
        const deck = await servedModule(origin, `/@fs${deckModule}`);
        const specifier = /from "([^"]+)"/.exec(deck)?.[1] ?? "";
        expect(specifier).toContain("/.vite/deps/fixture-browser-mapping.js");
        const optimized = await servedModule(origin, specifier);
        const direct = await servedModule(origin, `/@fs${entry}`);
        expect.soft(direct).toContain("browser-path.js");
        expect(optimized).toContain("fixture browser path");
      } finally {
        await server.close();
      }
    });
  });

  it("initializes an optimized CommonJS dependency with a module-scope native require", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      const dependency = join(project, "node_modules", "fixture-native-commonjs");
      await mkdir(dependency, { recursive: true });
      await installOmniFocusSdk(project);
      await writeFile(join(dependency, "package.json"), '{"name":"fixture-native-commonjs","main":"index.cjs"}');
      await writeFile(join(dependency, "index.cjs"), `
        const childProcess = require("node:child_process");
        const sdk = require("@ofocus/sdk");
        module.exports = {
          status: "ready",
          run: () => childProcess.execFile("simulator-fixture-command"),
          query: () => sdk.queryTasks({}),
        };
      `);
      await writeFile(deckModule, 'export { default } from "fixture-native-commonjs";');
      const server = await startDevServer({ deckModule, secretStore: noSecrets, open: false, port: 0 });
      try {
        const origin = server.resolvedUrls?.local[0];
        const deck = await servedModule(origin, `/@fs${deckModule}`);
        const specifier = /"([^"]+\/\.vite\/deps\/[^"]+)"/.exec(deck)?.[1] ?? "";
        expect(specifier).toContain("/.vite/deps/fixture-native-commonjs.js");
        const optimized = await servedModule(origin, specifier);
        // An import-free bundle can run without a browser resolver. Reject an
        // emitted native import before handing the synthetic fixture to Node.
        expect(optimized).not.toMatch(/\b(?:import|from)\s*["']node:/);
        const { default: fixture } = await import(/* @vite-ignore */ standInUrl(optimized)) as {
          default: { status: string; run: () => unknown; query: () => Promise<unknown> };
        };
        expect(fixture.status).toBe("ready");
        expect(fixture.run).toThrow(TypeError);
        await expect(fixture.query()).rejects.toThrow("@ofocus/sdk.queryTasks is unavailable in the simulator preview.");
      } finally {
        await server.close();
      }
    });
  });

  describe.each(["direct", "prebundled"] as const)("%s imports", (route) => {
    it.each([false, true])("stands in for the OmniFocus SDK without a browser entry (installed: %s)", async (installed) => {
      await withEntry(`
        import { queryTasks } from "@ofocus/sdk";
        export const query = () => queryTasks({});
      `, async (entry, origin) => {
        const fixture = await evaluatedCompatibilityFixture<{ query(): Promise<unknown> }>(origin, entry);
        await expect(fixture.query()).rejects.toThrow("@ofocus/sdk.queryTasks is unavailable in the simulator preview.");
      }, installed ? installOmniFocusSdk : undefined, route);
    });

    it("uses the installed SDK's browser export condition", async () => {
      await withEntry(`
        import { queryTasks } from "@ofocus/sdk";
        export const tasks = await queryTasks();
      `, async (entry, origin) => {
        const fixture = await evaluatedCompatibilityFixture<{ tasks: string }>(origin, entry);
        expect(fixture.tasks).toBe("conditional browser fixture data");
      }, async (project) => {
        await installOmniFocusSdk(project);
        const sdk = join(project, "node_modules", "@ofocus", "sdk");
        await writeFile(join(sdk, "package.json"), '{"name":"@ofocus/sdk","type":"module","exports":{"browser":"./browser.js","default":"./index.js"}}');
        await writeFile(join(sdk, "browser.js"), 'export const queryTasks = async () => "conditional browser fixture data";');
      }, route);
    });

    it.each(["browser", "node"] as const)("handles an SDK exported only under the %s condition", async (condition) => {
      await withEntry(`
        import { queryTasks } from "@ofocus/sdk";
        export const query = () => queryTasks();
      `, async (entry, origin) => {
        const fixture = await evaluatedCompatibilityFixture<{ query(): Promise<unknown> }>(origin, entry);
        if (condition === "browser") {
          await expect(fixture.query()).resolves.toBe("browser-only fixture data");
        } else {
          await expect(fixture.query()).rejects.toThrow("@ofocus/sdk.queryTasks is unavailable in the simulator preview.");
        }
      }, async (project) => {
        await installOmniFocusSdk(project);
        const sdk = join(project, "node_modules", "@ofocus", "sdk");
        await writeFile(join(sdk, "package.json"), JSON.stringify({ name: "@ofocus/sdk", type: "module", exports: { [condition]: "./only.js" } }));
        await writeFile(join(sdk, "only.js"), "export const queryTasks = async () => \"browser-only fixture data\";");
      }, route);
    });

    it("initializes with an unused unsupported native import", async () => {
      await withEntry('import "node:dgram";\nexport const ready = "ready";', async (entry, origin) => {
        const fixture = await evaluatedCompatibilityFixture<{ ready: string }>(origin, entry);
        expect(fixture.ready).toBe("ready");
      }, undefined, route);
    });
  });

  describe("project built-in stand-ins", () => {
    it("can resolve a default stand-in during initialization and defer its native read", async () => {
      await withEntry(`
        import fs from "node:fs/promises";
        const adapter = await Promise.resolve(fs);
        export const ready = adapter === fs;
        export const read = () => adapter.readFile("/__liquideck_preview__/fixture");
      `, async (entry, origin) => {
        const fixture = await evaluatedCompatibilityFixture<{ ready: boolean; read(): Promise<unknown> }>(origin, entry);
        expect(fixture.ready).toBe(true);
        await expect(fixture.read()).rejects.toThrow(/node:fs\/promises\.readFile/);
      });
    });

    it("handles ordinary object coercion, serialization, and protocol probes on a default stand-in", async () => {
      await withEntry(`
        import fs from "node:fs/promises";
        // Implicit hooks must leave the stand-in usable as a plain object.
        export const string = () => String(fs);
        export const localeString = () => fs.toLocaleString();
        export const hasNumericValue = () => !Number.isNaN(Number(fs));
        export const json = () => JSON.stringify(fs);
        export const sameObjectAfterConcat = () => [].concat(fs)[0] === fs;
        export const arrayLikeLength = () => Array.from(fs).length;
        export const stringSearch = () => "-".search(fs);
        export const constructorName = () => fs.constructor.name;
        export const absentHooks = () => [
          fs.__esModule, fs.inspect, fs[Symbol.for("nodejs.util.inspect.custom")],
          fs["@@iterator"], fs[Symbol.iterator], fs[Symbol.asyncIterator],
          fs.$$typeof, fs.asymmetricMatch, fs.nodeType, fs.tagName,
          fs["@@__IMMUTABLE_ITERABLE__@@"], fs["@@__IMMUTABLE_RECORD__@@"],
        ].every(hook => hook === undefined);
      `, async (entry, origin) => {
        const fixture = await evaluatedCompatibilityFixture<{
          string(): string;
          localeString(): string;
          hasNumericValue(): boolean;
          json(): string;
          sameObjectAfterConcat(): boolean;
          arrayLikeLength(): number;
          stringSearch(): number;
          constructorName(): string;
          absentHooks(): boolean;
        }>(origin, entry);
        expect(fixture.string()).toBe("[object Object]");
        expect(fixture.localeString()).toBe("[object Object]");
        expect(fixture.hasNumericValue()).toBe(false);
        expect(fixture.json()).toBe("{}");
        expect(fixture.sameObjectAfterConcat()).toBe(true);
        expect(fixture.arrayLikeLength()).toBe(0);
        expect(fixture.stringSearch()).toBe(-1);
        expect(fixture.constructorName()).toBe("Object");
        expect(fixture.absentHooks()).toBe(true);
      });
    });

    it("initializes with a supported default import and fails deferred native access", async () => {
      await withEntry(`
        import fs, { readFile } from "node:fs/promises";
        export const ready = "ready";
        export const sameRead = () => fs.readFile === readFile;
        export const read = () => fs.readFile("/__liquideck_preview__/fixture");
        export const unsupported = () => fs.stat;
        export const inherited = () => fs.__defineGetter__;
      `, async (entry, origin) => {
        const fixture = await evaluatedCompatibilityFixture<{
          ready: string;
          sameRead(): boolean;
          read(): Promise<unknown>;
          unsupported(): unknown;
          inherited(): unknown;
        }>(origin, entry);
        expect(fixture.ready).toBe("ready");
        expect(fixture.sameRead()).toBe(true);
        await expect(fixture.read()).rejects.toThrow(/node:fs\/promises\.readFile/);
        expect(() => fixture.unsupported()).toThrow(/node:fs\/promises\.stat/);
        expect(() => fixture.inherited()).toThrow(/node:fs\/promises\.__defineGetter__/);
      });
    });
  });
});
