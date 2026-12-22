/**
 * The places of a user project, and the check that a project keeps to them.
 *
 * A user project has one place for each part of a deck, named after what
 * goes in it, and each is written by one role: the curator writes the
 * sources, feeds and their actions; the designer writes the rest. The
 * places and the rules between them are the model's (deck-kit's
 * `the-model` and `build-a-key` skills, and its designer and curator):
 *
 * - every module under `src/` sits in a place;
 * - a source, a feed or an action imports nothing the designer writes;
 * - each part is made in its place: a source and its actions in
 *   `src/sources/`, a control in `src/keys/`, UI state in `src/state/` or,
 *   when only one control reads it, beside that control in `src/keys/`, the
 *   roles, the style and the deck in their own files;
 * - only a source or an action reaches outside the deck, so a control
 *   reads the world only as data, through its view.
 *
 * `test/` is outside `src/` and may import anything.
 *
 * The check reads the project's modules as source text and resolves the
 * relative imports between them by path. The TypeScript compiler, which
 * every user project already has, parses each module; it is loaded only
 * when a check runs, so a test that imports the test deck never loads it.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";

import type * as TypeScript from "typescript";

/**
 * One place of a user project, by its path relative to the project root. A
 * directory place ends in `/` and holds every module under it, at any
 * depth; a file place is that one module and no other, so `src/deck.tsx`
 * or `src/roles.js` is in no place.
 *
 * @public
 */
export type PlacePath = "src/sources/" | "src/state/" | "src/keys/" | "src/roles.ts" | "src/style.ts" | "src/deck.ts";

/**
 * The places of a user project, each once, in the order of the table in
 * deck-kit's `the-model` skill, "Where each thing lives in the project":
 * sources, the deck's UI state, keys, roles, style, deck.
 *
 * @public
 */
export const PLACES: readonly PlacePath[] = ["src/sources/", "src/state/", "src/keys/", "src/roles.ts", "src/style.ts", "src/deck.ts"];

/**
 * A rule of the places, by name:
 *
 * - `every-module-has-a-place`: every module under `src/` sits in one of
 *   the {@link PLACES}.
 * - `sources-know-nothing-of-the-deck`: a module under `src/sources/`
 *   imports nothing from `src/keys/`, `src/state/`, `src/roles.ts`,
 *   `src/style.ts` or `src/deck.ts`, not even a type.
 * - `made-in-its-place`: these functions of `@liquideck/core` are taken
 *   only where their responsibility lives: `defineSource`, `defineFeed`,
 *   `defineKeptSource`, `defineActions`, `action` and `openUrl` in
 *   `src/sources/`; `key`, `dial`,
 *   `stripLayer`, `container` and `reaction` in `src/keys/`; `state` in `src/state/`
 *   or `src/keys/`; `defineRoles` in `src/roles.ts`; `defineStyle` in
 *   `src/style.ts`; `defineDeck` and `page` in `src/deck.ts`. Every other
 *   export of the package may be taken anywhere. The check sees a function
 *   taken by a named import (`import { action } from "@liquideck/core"`,
 *   under its own name or another), by a named re-export
 *   (`export { action } from "@liquideck/core"`), and read by name from a
 *   namespace import (`import * as core from "@liquideck/core"`, then
 *   `core.action`), only when that namespace identifier resolves to the
 *   import's binding; a same-named parameter or local binding is not the
 *   import. A type-only import or re-export takes no value and is
 *   not judged. The check sees no other form, so, for example, these pass:
 *   `export * from "@liquideck/core"` or
 *   `export * as core from "@liquideck/core"`; a function destructured from
 *   a namespace import (`const { action } = core`), read by computed name
 *   (`core["action"]`) or through another name for the namespace
 *   (`const c = core; c.action`); a dynamic `import("@liquideck/core")` or
 *   `require`; and the package reached through another module that
 *   re-exports it. The check cannot establish which app owns an arbitrary
 *   URL string, so it does not judge URL construction or string contents.
 * - `only-sources-and-actions-reach-the-world`: outside `src/sources/`,
 *   which holds the sources and their actions, no module imports
 *   `child_process`, `http`, `https` or `http2` (with or without the
 *   `node:` prefix) as a value, by an `import` or `export ... from`
 *   declaration, `import ... = require(...)`, `import(...)` or
 *   `require(...)`, and no module calls a function by the bare name
 *   `fetch`. A type-only import or re-export of those modules is allowed:
 *   `import type` or `export type`, one whose every named binding is
 *   marked `type` (`import { type Agent }`, `export { type Agent }`), or
 *   `import("node:http")` in a type. The check sees nothing else, so, for
 *   example, a process spawned or a request made through another package
 *   such as execa or undici, or through `globalThis.fetch`, passes.
 *
 * @public
 */
export type PlaceRule = "every-module-has-a-place" | "sources-know-nothing-of-the-deck" | "made-in-its-place" | "only-sources-and-actions-reach-the-world";

/**
 * One way a user project departs from its places: which file, which rule,
 * what was found there and the remedy. `found` and `remedy` are wording
 * for people to read and may change in any release; code that acts on a
 * violation matches on `rule`, `file` and `line`.
 *
 * @public
 */
export interface PlaceViolation {
  /** The rule broken. */
  readonly rule: PlaceRule;
  /** The module, relative to the project root with `/` separators (`src/keys/ring.tsx`). */
  readonly file: string;
  /**
   * The line, from 1, where the violation is found: for an imported or
   * re-exported module, the line its `import`, `export ... from`,
   * `import(...)` or `require(...)` starts on; for a function of
   * `@liquideck/core`, the line of its name in the import or re-export, or
   * the line where it is read from a namespace import; for a call of
   * `fetch`, the line the call starts on. `undefined` when the module as a
   * whole is in no place.
   */
  readonly line: number | undefined;
  /**
   * What was found in the module, in words: what it imports, re-exports or
   * calls (`imports ../keys/ring.js, which is in src/keys/`,
   * `imports node:child_process`, `imports defineActions from @liquideck/core`,
   * `re-exports action from @liquideck/core`, `calls fetch`), or that it
   * `is in no place`. A re-export from a project module or a Node module
   * (`export { ring } from "../keys/ring.js"`) is worded as an import, and a
   * function of `@liquideck/core` read from a namespace import as
   * `imports`.
   */
  readonly found: string;
  /** What to do about it, in words, naming the place the thing belongs in. */
  readonly remedy: string;
}

/** What each place holds, as the model's table says it; the wording of the placement remedy. */
const HOLDS: Readonly<Record<PlacePath, string>> = {
  "src/sources/": "sources, feeds and the actions that change what they read",
  "src/state/": "the deck's own UI state, read by more than one control",
  "src/keys/": "keys, dials, the strip layer, containers, reactions, and the components they draw with",
  "src/roles.ts": "the roles controls name",
  "src/style.ts": "the deck's style",
  "src/deck.ts": "pages, placements, dials, the strip, reactions and the deck",
};

/** The file extensions of a module the check reads. A declaration file (`.d.ts`) holds no code and has no place. */
const MODULE_EXTENSION = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/;

/** A declaration file: `.d.ts`, `.d.mts`, `.d.cts`. */
const DECLARATION = /\.d\.[cm]?ts$/;

/** The source directory the places are under. */
const SRC = "src";

/** The core package, some of whose functions may be imported only in one place. */
const CORE = "@liquideck/core";

/** The places a source must import nothing from: everything the designer writes. */
const DESIGNER_PLACES: readonly PlacePath[] = ["src/state/", "src/keys/", "src/roles.ts", "src/style.ts", "src/deck.ts"];

/**
 * The functions of `@liquideck/core` that may be imported only in some
 * places, each with those places and the remedy that says where it belongs.
 * A function not listed (a drawing component, `showPage`, `step`, the
 * placements `at`, `across` and `columns`) may be imported anywhere.
 */
const PLACED_FUNCTIONS: readonly { readonly names: readonly string[]; readonly places: readonly PlacePath[]; readonly remedy: string }[] = [
  {
    names: ["defineSource", "defineFeed", "defineKeptSource"],
    places: ["src/sources/"],
    remedy: "A source, a feed or a kept source is written in src/sources/, one file per app; a key imports it and reads it with view.data(...).",
  },
  {
    names: ["defineActions", "action"],
    places: ["src/sources/"],
    remedy: "Actions are written beside the source whose data they change, in src/sources/; a key imports the action and returns it from a press.",
  },
  {
    names: ["openUrl"],
    places: ["src/sources/"],
    remedy: "App URL actions are written beside the source for that app, in src/sources/; a key imports a named helper and returns its action from a press.",
  },
  {
    names: ["key", "dial", "stripLayer", "container", "reaction"],
    places: ["src/keys/"],
    remedy: "Keys, dials, the strip layer, containers and reactions are written in src/keys/, one design per file; src/deck.ts places them.",
  },
  {
    names: ["state"],
    places: ["src/state/", "src/keys/"],
    remedy: "UI state is made in src/state/ when it is the deck's and more than one control reads it, or, when only one control reads it, in src/keys/ beside that control: in its factory, a container's content, or its file's module scope.",
  },
  { names: ["defineRoles"], places: ["src/roles.ts"], remedy: "The roles are made in src/roles.ts; a key imports them from there." },
  { names: ["defineStyle"], places: ["src/style.ts"], remedy: "The deck's style is made in src/style.ts; src/deck.ts imports it from there." },
  { names: ["defineDeck", "page"], places: ["src/deck.ts"], remedy: "The pages and the deck are made in src/deck.ts, the one module that places controls." },
];

/** The Node modules through which code reaches outside: a process spawn (and `osascript` with it) and an HTTP call. */
const WORLD_MODULES: ReadonlySet<string> = new Set(["child_process", "http", "https", "http2"]);

/** The remedy for a module outside `src/sources/` that reaches the world. */
const WORLD_REMEDY = "Only a source or an action reaches outside the deck; write it in src/sources/, and read its data through view.data(...) or fire the action from a press.";

/** The remedy for a module that sits in no place. */
const PLACEMENT_REMEDY = `Move it to the place of what it holds: ${PLACES.map((place) => `${place} (${HOLDS[place]})`).join("; ")}.`;

/** The remedy for a source that imports from the designer's places. */
const SOURCE_REMEDY = `A source, a feed or an action imports nothing the designer writes (${DESIGNER_PLACES.join(", ")}); keep what both need in src/sources/, and let the designer's module import it from there.`;

/** The place a path relative to the project root sits in, if any. A file place matches only its own path. */
function placeOf(path: string): PlacePath | undefined {
  return PLACES.find((place) => (place.endsWith("/") ? path.startsWith(place) : path === place));
}

/**
 * The place an import's target sits in. A relative import names its target
 * the way the compiler resolves it, so `../roles.js` and `../roles` are
 * `src/roles.ts`, and `../keys` is under `src/keys/`.
 */
function placeOfTarget(target: string): PlacePath | undefined {
  const stem = target.replace(MODULE_EXTENSION, "");
  return PLACES.find((place) => (place.endsWith("/") ? `${target}/`.startsWith(place) : stem === place.replace(MODULE_EXTENSION, "")));
}

/** One import a module makes, as written. */
interface ModuleImport {
  readonly specifier: string;
  readonly line: number;
  /** Whether only types are imported, which reach nothing at runtime. */
  readonly typeOnly: boolean;
}

/** One value taken from `@liquideck/core`: a named import, a read by name from a namespace import, or a named re-export. */
interface CoreImport {
  readonly name: string;
  readonly line: number;
  /** How the module takes it, as a violation says it. */
  readonly how: "imports" | "re-exports";
}

/** What the check needs of one module. */
interface ModuleFacts {
  readonly imports: readonly ModuleImport[];
  readonly coreImports: readonly CoreImport[];
  /** The lines that call the global `fetch`. */
  readonly fetches: readonly number[];
}

/** The TypeScript compiler, loaded once, on the first check. */
let compiler: Promise<typeof TypeScript> | undefined;

/** Load the TypeScript compiler, this package's peer dependency, saying what is missing when it cannot be loaded. */
function loadCompiler(): Promise<typeof TypeScript> {
  const loading = (compiler ??= import("typescript").catch((error: unknown) => {
    compiler = undefined;
    throw new Error(`checking the places needs typescript, a peer dependency of @liquideck/testing: ${error instanceof Error ? error.message : String(error)}`);
  }));
  return loading;
}

/** The script kind the compiler parses a module as, by its extension. */
function scriptKind(ts: typeof TypeScript, file: string): TypeScript.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (file.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/**
 * Bind names within one parsed module, without resolving imports or loading
 * libraries or project configuration. Only lexical identity is needed: a
 * namespace member belongs to its import binding, never to a same-named
 * parameter or local declaration, including before a hoisted declaration
 * or within a block's temporal dead zone. TypeScript supplies the symbols;
 * namespaceBindingAt corrects its parameter/body boundary to match JavaScript.
 * The host exposes only this source; checking places does not type-check
 * user code or follow the package exports that this module imports.
 */
function moduleBindings(ts: typeof TypeScript, source: TypeScript.SourceFile): TypeScript.TypeChecker {
  const host: TypeScript.CompilerHost = {
    getSourceFile: (file) => file === source.fileName ? source : undefined,
    getDefaultLibFileName: () => "",
    writeFile: () => {
      // Binding is read-only; this host has no emitted output to persist.
    },
    getCurrentDirectory: () => "",
    getDirectories: () => [],
    fileExists: (file) => file === source.fileName,
    readFile: () => undefined,
    getCanonicalFileName: (file) => file,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
  };
  return ts.createProgram([source.fileName], { noLib: true, noResolve: true, allowJs: true }, host).getTypeChecker();
}

/**
 * The value binding a namespace identifier reads. TypeScript can return a
 * body function's symbol from a default parameter, although JavaScript's
 * parameter environment cannot see declarations confined to that body.
 * Discard only those body-only bindings and look outside the function,
 * retaining a named function expression's own binding. Parameters, including
 * later parameters and destructured bindings, still shadow outer names.
 * Each enclosing parameter environment matters: a closure or nested default
 * can cross several of these boundaries before reaching the namespace.
 */
function namespaceBindingAt(ts: typeof TypeScript, checker: TypeScript.TypeChecker, name: TypeScript.Identifier): TypeScript.Symbol | undefined {
  let symbol = checker.getSymbolAtLocation(name);
  for (let scope: TypeScript.Node = name.parent; !ts.isSourceFile(scope); scope = scope.parent) {
    if (!ts.isParameter(scope)) continue;
    const owner = scope.parent;
    if (!ts.isFunctionLike(owner) || !("body" in owner) || owner.body === undefined) continue;
    const body = owner.body;
    const inBody = (declaration: TypeScript.Declaration): boolean => {
      for (let parent: TypeScript.Node = declaration; !ts.isSourceFile(parent); parent = parent.parent) {
        if (parent === body) return true;
      }
      return false;
    };
    if (symbol?.declarations === undefined || symbol.declarations.length === 0 || !symbol.declarations.every(inBody)) continue;
    symbol = ts.isFunctionExpression(owner) && owner.name?.text === name.text
      ? checker.getSymbolAtLocation(owner.name)
      : checker.resolveName(name.text, owner.parent, ts.SymbolFlags.Value, false);
  }
  return symbol;
}

/**
 * The places check treats a named list as type-only when it has at least
 * one specifier and each is marked `type`. Empty braces still count as a
 * module dependency. A default import alongside the list is a separate binding.
 */
function hasOnlyTypeSpecifiers(bindings: TypeScript.NamedImports | TypeScript.NamedExports): boolean {
  return bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
}

/** Parse one module and collect its imports, the values it imports from `@liquideck/core` and its calls to `fetch`. */
function readFacts(ts: typeof TypeScript, file: string, text: string): ModuleFacts {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(ts, file));
  const lineOf = (node: TypeScript.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const imports: ModuleImport[] = [];
  const coreImports: CoreImport[] = [];
  const fetches: number[] = [];
  const coreNamespaces: TypeScript.Identifier[] = [];

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === CORE) {
      const clause = statement.importClause;
      const bindings = clause?.namedBindings;
      if (clause === undefined || clause.phaseModifier === ts.SyntaxKind.TypeKeyword || bindings === undefined) continue;
      if (ts.isNamespaceImport(bindings)) {
        coreNamespaces.push(bindings.name);
      } else {
        for (const element of bindings.elements) {
          if (!element.isTypeOnly) coreImports.push({ name: (element.propertyName ?? element.name).text, line: lineOf(element), how: "imports" });
        }
      }
    } else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === CORE) {
      const clause = statement.exportClause;
      if (statement.isTypeOnly || clause === undefined || !ts.isNamedExports(clause)) continue;
      for (const element of clause.elements) {
        if (!element.isTypeOnly) coreImports.push({ name: (element.propertyName ?? element.name).text, line: lineOf(element), how: "re-exports" });
      }
    }
  }

  // Keep alias symbols intact: resolving an import's target would lose the
  // local binding identity and require loading code outside this module.
  const checker = coreNamespaces.length === 0 ? undefined : moduleBindings(ts, source);
  const namespaceSymbols = new Set(coreNamespaces.map((name) => checker?.getSymbolAtLocation(name)).filter((symbol) => symbol !== undefined));

  const visit = (node: TypeScript.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typeOnly = clause?.phaseModifier === ts.SyntaxKind.TypeKeyword
        || (clause?.name === undefined && bindings !== undefined && ts.isNamedImports(bindings) && hasOnlyTypeSpecifiers(bindings));
      imports.push({ specifier: node.moduleSpecifier.text, line: lineOf(node), typeOnly });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.exportClause;
      const typeOnly = node.isTypeOnly || (clause !== undefined && ts.isNamedExports(clause) && hasOnlyTypeSpecifiers(clause));
      imports.push({ specifier: node.moduleSpecifier.text, line: lineOf(node), typeOnly });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      imports.push({ specifier: node.moduleReference.expression.text, line: lineOf(node), typeOnly: node.isTypeOnly });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push({ specifier: node.argument.literal.text, line: lineOf(node), typeOnly: true });
    } else if (ts.isCallExpression(node)) {
      const [first] = node.arguments;
      const literal = first !== undefined && ts.isStringLiteralLike(first) ? first.text : undefined;
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && literal !== undefined) {
        imports.push({ specifier: literal, line: lineOf(node), typeOnly: false });
      } else if (ts.isIdentifier(node.expression) && node.expression.text === "require" && literal !== undefined) {
        imports.push({ specifier: literal, line: lineOf(node), typeOnly: false });
      } else if (ts.isIdentifier(node.expression) && node.expression.text === "fetch") {
        fetches.push(lineOf(node));
      }
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && checker !== undefined) {
      const symbol = namespaceBindingAt(ts, checker, node.expression);
      if (symbol !== undefined && namespaceSymbols.has(symbol)) {
        coreImports.push({ name: node.name.text, line: lineOf(node), how: "imports" });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { imports, coreImports, fetches };
}

/** The violations of one module that sits in `place`. */
function violationsOf(file: string, place: PlacePath, facts: ModuleFacts): PlaceViolation[] {
  const violations: PlaceViolation[] = [];
  const isSource = place === "src/sources/";
  for (const { specifier, line, typeOnly } of facts.imports) {
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      const target = placeOfTarget(posix.normalize(posix.join(posix.dirname(file), specifier)));
      if (isSource && target !== undefined && DESIGNER_PLACES.includes(target)) {
        violations.push({ rule: "sources-know-nothing-of-the-deck", file, line, found: `imports ${specifier}, which is in ${target}`, remedy: SOURCE_REMEDY });
      }
    } else if (!isSource && !typeOnly && WORLD_MODULES.has(specifier.replace(/^node:/, ""))) {
      violations.push({ rule: "only-sources-and-actions-reach-the-world", file, line, found: `imports ${specifier}`, remedy: WORLD_REMEDY });
    }
  }
  if (!isSource) {
    for (const line of facts.fetches) {
      violations.push({ rule: "only-sources-and-actions-reach-the-world", file, line, found: "calls fetch", remedy: WORLD_REMEDY });
    }
  }
  for (const { name, line, how } of facts.coreImports) {
    const placed = PLACED_FUNCTIONS.find((each) => each.names.includes(name));
    if (placed !== undefined && !placed.places.includes(place)) {
      violations.push({ rule: "made-in-its-place", file, line, found: `${how} ${name} from ${CORE}`, remedy: placed.remedy });
    }
  }
  return violations;
}

/** Every module under a directory, as `/`-separated paths relative to `root`. */
async function modulesUnder(root: string, dir: string): Promise<string[]> {
  const modules: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") modules.push(...(await modulesUnder(root, path)));
    } else if (entry.isFile() && MODULE_EXTENSION.test(entry.name) && !DECLARATION.test(entry.name)) {
      modules.push(relative(root, path).split(sep).join("/"));
    }
  }
  return modules;
}

/** Sorted by file, then by line (a misplaced module first), so a report is stable. */
function byFileAndLine(a: PlaceViolation, b: PlaceViolation): number {
  return a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0) || a.found.localeCompare(b.found);
}

/**
 * Check a user project against its places.
 *
 * Reads every module under `src/` (TypeScript and JavaScript, JSX
 * included) and reports each that sits in no place, and each import,
 * re-export or call in a placed module that breaks a rule of
 * {@link PlaceRule}. A module in no place is reported once, for where it
 * is; its imports are judged once it is in a place.
 *
 * What it does not see: anything outside `src/` (so `test/` may import
 * anything), any `node_modules` directory under `src/`, declaration files
 * (`.d.ts`), and symbolic links: a symlinked module or directory under
 * `src/` is skipped, so a module in no place reached that way is not
 * reported. It resolves only relative imports (`./` and `../`), by
 * path, so an import through a `tsconfig.json` path alias, a `#` import
 * from the package's `imports` field, or an import of the project by its
 * own package name is not followed, and a module under `src/sources/` that
 * imports from `src/keys/`, `src/state/`, `src/roles.ts`, `src/style.ts` or
 * `src/deck.ts` that way is not reported.
 *
 * @param projectDir - The user project's root, the directory holding `src/`. A relative path is resolved against the current working directory.
 * @returns Every violation, sorted by file and line; empty when the project keeps to its places. Rejects with an Error when `projectDir` has no `src/` directory, or when `typescript`, this package's peer dependency, cannot be loaded.
 *
 * @example
 * ```ts
 * const violations = await checkPlaces(dir);
 * for (const violation of violations) {
 *   console.error(formatPlaceViolation(violation));
 * }
 * ```
 *
 * @public
 */
export async function checkPlaces(projectDir: string): Promise<readonly PlaceViolation[]> {
  const srcDir = join(projectDir, SRC);
  if (!(await stat(srcDir).then((entry) => entry.isDirectory(), () => false))) {
    throw new Error(`${projectDir} has no ${SRC}/ directory; a user project keeps its deck under ${SRC}/.`);
  }
  const ts = await loadCompiler();
  const violations: PlaceViolation[] = [];
  for (const file of await modulesUnder(projectDir, srcDir)) {
    const place = placeOf(file);
    if (place === undefined) {
      violations.push({ rule: "every-module-has-a-place", file, line: undefined, found: "is in no place", remedy: PLACEMENT_REMEDY });
      continue;
    }
    violations.push(...violationsOf(file, place, readFacts(ts, file, await readFile(join(projectDir, file), "utf8"))));
  }
  return violations.sort(byFileAndLine);
}

/**
 * A violation as one line: where it is, what was found, the rule in
 * parentheses, and the remedy. Where it is means the file and its line,
 * or the file alone for a module in no place.
 *
 * @example
 * ```
 * src/keys/ring.tsx:4: imports defineActions from @liquideck/core (made-in-its-place). Actions are written beside …
 * src/helpers.ts: is in no place (every-module-has-a-place). Move it to the place of what it holds: …
 * ```
 *
 * @param violation - The violation to print, as {@link checkPlaces} reported it.
 * @returns One line, without a trailing newline.
 *
 * @public
 */
export function formatPlaceViolation(violation: PlaceViolation): string {
  const where = violation.line === undefined ? violation.file : `${violation.file}:${String(violation.line)}`;
  return `${where}: ${violation.found} (${violation.rule}). ${violation.remedy}`;
}
