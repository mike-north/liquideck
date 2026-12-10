/**
 * Native dependencies provided only to the simulator's browser module graph.
 * The examples can finish import-time setup, but any operation that would
 * reach the host fails through the deck's usual source or action handling.
 */
import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

import { createIdResolver, defaultExternalConditions } from "vite";
import type { Plugin } from "vite";

/** The virtual module ID keeps the requested specifier visible in browser linking errors. */
const PREFIX = "\0liquideck-preview:";

/** Vite uses this client ID when a built-in has no browser implementation. */
const BROWSER_EXTERNAL = "__vite-browser-external:";

/** The package whose native entry requires the host OmniFocus installation. */
const OMNIFOCUS_SDK = "@ofocus/sdk";

/** Build a browser-side error without embedding anything from the user's machine. */
function unavailable(module: string, operation: string): string {
  return `new Error(${JSON.stringify(`${module}.${operation} is unavailable in the simulator preview.`)})`;
}

/** Browser implementations for the imports used by the deck-kit examples. */
const modules = new Map<string, string>([
  ["node:child_process", `
    // A caller receives a failure, never a child or successful output.
    export function execFile(...args) {
      const error = ${unavailable("node:child_process", "execFile")};
      const callback = args.at(-1);
      if (typeof callback !== "function") throw error;
      queueMicrotask(() => callback(error, "", ""));
    }
    export default standIn({ execFile });
  `],
  ["node:fs/promises", `
    // File reads reject and watches cannot connect to a host directory.
    export async function readFile() { throw ${unavailable("node:fs/promises", "readFile")}; }
    export function watch() { throw ${unavailable("node:fs/promises", "watch")}; }
    export default standIn({ readFile, watch });
  `],
  ["node:os", `
    // Path setup has an inert root and cannot expose the user's home.
    export function homedir() { return "/__liquideck_preview__"; }
    export default standIn({ homedir });
  `],
  ["node:path", `
    // Assemble the synthetic home and its relative path components.
    export function join(...parts) { return parts.filter(Boolean).join("/"); }
    export default standIn({ join });
  `],
  ["node:util", `
    // Adapting the callback is harmless at import time and preserves its failure.
    export function promisify(fn) {
      return (...args) => new Promise((resolve, reject) => {
        fn(...args, (error, value) => error == null ? resolve(value) : reject(error));
      });
    }
    export default standIn({ promisify });
  `],
  [OMNIFOCUS_SDK, `
    // Neither read nor mutation reports success or consults an installed SDK.
    export async function queryTasks() { throw ${unavailable(OMNIFOCUS_SDK, "queryTasks")}; }
    export async function completeTask() { throw ${unavailable(OMNIFOCUS_SDK, "completeTask")}; }
    export default standIn({ queryTasks, completeTask });
  `],
]);

/** Match only table entries, including the bare forms of supported Node built-ins. */
function previewSpecifier(id: string): string | undefined {
  const specifier = modules.has(id) ? id : `node:${id}`;
  return modules.has(specifier) ? specifier : undefined;
}

/** Provide inert operations to the client graph and to prebundled SDK consumers. */
function loadStandIn(id: string): string | undefined {
  if (!id.startsWith(PREFIX)) {
    return undefined;
  }
  const specifier = id.slice(PREFIX.length);
  const source = modules.get(specifier);
  if (source === undefined) {
    return undefined;
  }
  return `
    // Optional protocols must be absent so ordinary value handling can use
    // its plain-object fallback instead of failing during a property read.
    const absentValueHooks = new Set([
      // Promise assimilation, JSON serialization, and array-like handling.
      "then", "toJSON", "length",
      Symbol.toPrimitive, Symbol.toStringTag, Symbol.isConcatSpreadable,
      Symbol.iterator, Symbol.asyncIterator, "@@iterator",
      // Pattern matching, instance and constructor hooks, and disposal.
      Symbol.match, Symbol.matchAll, Symbol.replace, Symbol.search, Symbol.split,
      Symbol.hasInstance, Symbol.species, Symbol.unscopables, Symbol.dispose, Symbol.asyncDispose,
      // Module interop, inspection, and formatter type detection.
      "__esModule", "inspect", Symbol.for("nodejs.util.inspect.custom"),
      "$$typeof", "asymmetricMatch", "nodeType", "tagName", "hasAttribute",
      "@@__IMMUTABLE_ITERABLE__@@", "@@__IMMUTABLE_RECORD__@@",
    ]);

    // Coercion and inspection reuse Object's ordinary behavior. Only these
    // inherited members are exposed, so extension methods cannot appear native.
    const plainObjectMembers = new Set([
      "constructor", "toString", "toLocaleString", "valueOf",
      "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable",
    ]);

    // Default imports share the named functions. The fixed target prevents
    // adding apparent operations, and other reads report unavailable members.
    function standIn(operations) {
      return new Proxy(Object.freeze(operations), {
        get(target, key) {
          if (Object.hasOwn(target, key)) return target[key];
          if (absentValueHooks.has(key)) return undefined;
          if (plainObjectMembers.has(key)) return Object.prototype[key];
          throw new Error(${JSON.stringify(`${specifier}.`)} + String(key) + " is unavailable in the simulator preview.");
        },
      });
    }
    ${source}
  `;
}

/**
 * An importer can arrive through a symlinked folder, so paths are compared by
 * where they really are. A path with no file keeps its spelling.
 */
function realPath(path: string): string {
  try {
    return realpathSync(path.replace(/[?#].*$/, ""));
  } catch {
    return path;
  }
}

/**
 * The folder of the deck's package, or the deck's own folder without a manifest.
 * The deck may be named as Vite accepts it, such as without its extension, so
 * only its folders are looked up.
 */
function projectFolder(deckModule: string): string {
  const own = dirname(deckModule);
  let folder = own;
  while (!existsSync(join(folder, "package.json"))) {
    if (dirname(folder) === folder) {
      return own;
    }
    folder = dirname(folder);
  }
  return folder;
}

/** An SDK that exports nothing for a platform has no entry there; Vite throws instead. */
async function entryOrNone<T>(lookup: Promise<T>): Promise<T | undefined> {
  try {
    return await lookup;
  } catch {
    return undefined;
  }
}

/** A source file in the deck's package, excluding installed dependencies. */
function isProjectSource(project: string, importer: string | undefined): boolean {
  if (importer === undefined || !isAbsolute(importer) || importer.split("/").includes("node_modules")) {
    return false;
  }
  const fromProject = relative(project, realPath(importer));
  return fromProject !== ".." && !fromProject.startsWith(`..${sep}`) && !isAbsolute(fromProject);
}

/**
 * Fill gaps in the deck's client module graph. Vite handles built-ins inside
 * dependencies, including their prebundled ESM and CommonJS interop.
 * @internal
 */
export function previewModules(deckModule: string): Plugin {
  const sdkStandIn = `${PREFIX}${OMNIFOCUS_SDK}`;
  let project = dirname(deckModule);
  let resolveBrowserSdk: (importer: string | undefined) => Promise<string | undefined>;
  let shouldStandInForSdk: (importer: string | undefined, resolved: string | undefined, isRequire: boolean) => Promise<boolean>;

  return {
    name: "liquideck-preview-native-fallbacks",
    apply: "serve",
    enforce: "pre",
    applyToEnvironment: (environment) => environment.name === "client",
    configureServer({ config, environments: { client } }) {
      // Vite reports importers by their real paths, so a symlinked checkout or
      // temporary folder must be compared by its real path too.
      project = realPath(projectFolder(deckModule));
      // A scan lookup gives the actual entry path before dependency optimization.
      const browserImport = createIdResolver(config, { scan: true });
      resolveBrowserSdk = (importer) => entryOrNone(browserImport(client, OMNIFOCUS_SDK, importer));
      // Compare the real client result with the SDK's native entry. Disable
      // browser fields, browser conditions, and TS paths only for the comparison.
      const nodeOptions = { conditions: [...defaultExternalConditions], mainFields: [], scan: true, tsconfigPaths: false };
      const nodeImport = createIdResolver(config, nodeOptions);
      const nodeRequire = createIdResolver(config, { ...nodeOptions, isRequire: true });
      shouldStandInForSdk = async (importer, resolved, isRequire) => {
        if (resolved === undefined) {
          return true;
        }
        if (await entryOrNone(nodeImport(client, OMNIFOCUS_SDK, importer, true)) !== undefined) {
          return false;
        }
        const resolveNodeEntry = isRequire ? nodeRequire : nodeImport;
        return resolved === await entryOrNone(resolveNodeEntry(client, OMNIFOCUS_SDK, importer));
      };
    },
    configEnvironment(name) {
      if (name !== "client") {
        return undefined;
      }
      return { optimizeDeps: { rolldownOptions: { plugins: [{
        name: "liquideck-preview-sdk-fallback",
        async resolveId(id, importer, { kind }) {
          if (id !== OMNIFOCUS_SDK) {
            return undefined;
          }
          const resolved = await entryOrNone(this.resolve(id, importer, { kind, skipSelf: true }));
          // Bundle the fallback at the requesting dependency so both import
          // and require keep the resolution context that selected it.
          return await shouldStandInForSdk(importer, resolved?.id, kind.startsWith("require"))
            ? sdkStandIn : resolved;
        },
        load: loadStandIn,
      }] } } };
    },
    async resolveId(id, importer, options) {
      if (id === OMNIFOCUS_SDK) {
        const resolved = await resolveBrowserSdk(importer);
        return await shouldStandInForSdk(importer, resolved, false)
          ? sdkStandIn : undefined;
      }
      const specifier = previewSpecifier(id);
      if (specifier === undefined || !isProjectSource(project, importer)) {
        return undefined;
      }
      const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
      return resolved && resolved.id !== `${BROWSER_EXTERNAL}${id}` ? resolved : `${PREFIX}${specifier}`;
    },
    load: loadStandIn,
  };
}
