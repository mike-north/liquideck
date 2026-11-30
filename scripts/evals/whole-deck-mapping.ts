/**
 * Checked post-subject translations belong to the observer, outside the
 * study project and reader material. They bind actual exported source
 * identities/shapes and literal authored reports to the ask's data. No
 * source fetch, action body or subject-authored observer hook is invoked.
 * A kept shape may name a unique same-file top-level const of inert literal
 * syntax, optionally asserted once as const; retained full-file evidence proves
 * that its binding is neither reassigned nor shadowed. Initial data stays literal.
 * Shorthand shape properties retain those same binding rules. Shorthand cadence
 * is still explicit, and optional reads can omit only declared optional fields.
 */
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import ts from "typescript";

import { isOneOf } from "../../packages/core/src/one-of-shape.ts";
import type { LoadedDeck, RuntimeSource, Shape } from "../fixtures/deck.ts";
import { isRecord } from "../fixtures/scenario.ts";
import { parseSourceInspection } from "../fixtures/source-inspection.ts";
import type { SourceInspection } from "../fixtures/source-inspection.ts";
import { WHOLE_DECK_FAMILIES, wholeDeckDeclaredReports } from "./whole-deck-data.ts";
import type { WholeDeckFamily } from "./whole-deck-data.ts";
import { WHOLE_DECK_CONTRACT } from "./whole-deck-protocol.ts";
import { deckInstant, inScoringZone } from "./truth.ts";
import { decodeValue } from "./wire.ts";
import { closedData as closed, dataLeaves as leaves, mappingCitation as citation, citedScalars, cadenceCitation, FRAMEWORK_CADENCE_FILE, parseTranslationPlan, planCitations, translateReport, validateOptionalReads } from "./whole-deck-translation.ts";
import type { MappingCitation, TranslationClock, TranslationPlan } from "./whole-deck-translation.ts";

/** One actual source report in the author's representation. */
interface Report {
  readonly value: unknown;
  readonly citations: readonly MappingCitation[];
}
/** A source may share an app family with another source; every loaded source is accounted for once. */
export interface MappedSource {
  readonly family: WholeDeckFamily | "record";
  /** A kept source initializes itself from its declaration; the observer never serves it app data. */
  readonly kind?: "kept";
  /** Only kept declarations carry arbitrary deck-owned initial data. */
  readonly initial?: unknown;
  /** App reports receive variants/failures; owned records receive one neutral initialization. */
  readonly purpose: "app" | "focus" | "awake" | "sun" | "lightsTimer" | "kept";
  /** One reviewed finite plan is the sole authority for every report variant. */
  readonly plan: TranslationPlan;
  readonly name: string;
  readonly shape: Shape;
  /** The reviewed polling interval; omitted authored cadence binds to the exact scoring-checkout default. */
  readonly cadenceMs: number | null;
  /** Exact authored or framework numeric witness; null for feeds and kept sources. */
  readonly cadence: MappingCitation | null;
  /** The exact public feed retention bound; null for polling and kept sources. */
  readonly keep: number | null;
  readonly declaration: MappingCitation;
  readonly variants: Readonly<Record<string, Report>>;
}
/** Admitted immutable meaning of the post-subject mapping. */
export interface WholeDeckMapping {
  readonly contract: typeof WHOLE_DECK_CONTRACT;
  readonly sources: readonly MappedSource[];
  /** Semantic question roles refer to exact authored page identities. */
  readonly pages: { readonly Work: string; readonly Home: string };
  readonly layout: MappingCitation;
}

/**
 * Scoring-time provenance retained beside a source reading so recovery never consults live code.
 * The whole source text proves omission; the framework witness retains its checked hash and exact line.
 * @internal
 */
export interface DefaultCadenceEvidence {
  readonly sourceText: string;
  readonly framework: MappingCitation;
}
/**
 * Whole-file declaration bytes prove a named kept shape without consulting live source during recovery.
 * @internal
 */
export interface KeptShapeEvidence {
  readonly sourceText: string;
}
/** Private scoring context carries only evidence that will also survive in retained inspections. */
interface ScoringSourceEvidence {
  readonly defaultCadence?: DefaultCadenceEvidence;
  readonly keptShape?: KeptShapeEvidence;
}
/** Per-source admission keeps public readings and optional declaration provenance separate from served world data. */
export interface MappedSourceInspection {
  readonly name: string;
  readonly reading: SourceInspection;
  /** Present only for a polling source using the checked framework default. */
  readonly defaultCadence?: DefaultCadenceEvidence;
  /** Present only when a kept source names a same-file shape constant. */
  readonly keptShape?: KeptShapeEvidence;
}
/** Admitted translation, independent public readings and retained default-cadence provenance. */
export interface WholeDeckMappingAdmission {
  readonly mapping: WholeDeckMapping;
  readonly bytes: string;
  readonly sha256: string;
  readonly inspections: readonly MappedSourceInspection[];
}

/** Validate only the core's existing data-shape shorthand, including closed objects and required task lists. */
function reportValue(shape: unknown, data: unknown, where: string): void {
  if (typeof shape === "string") {
    const ok = shape === "date" ? data instanceof Date && Number.isFinite(data.getTime()) : shape === "integer" ? typeof data === "number" && Number.isSafeInteger(data) : shape === "number" ? typeof data === "number" && Number.isFinite(data) : ["string", "boolean"].includes(shape) && typeof data === shape;
    if (!ok) throw new Error(`${where}: report does not conform to its loaded source shape.`);
    return;
  }
  if (Array.isArray(shape)) {
    if (shape.length !== 1 || !Array.isArray(data)) throw new Error(`${where}: expected a source list.`);
    data.forEach((item: unknown, index) => { reportValue(shape[0], item, `${where}[${String(index)}]`); });
    return;
  }
  if (!isRecord(shape)) throw new Error(`${where}: invalid source shape.`);
  if (isOneOf(shape)) {
    if (typeof data !== "string" || !shape.oneOf.includes(data)) throw new Error(`${where}: report is outside the declared choice.`);
    return;
  }
  if (!isRecord(data)) throw new Error(`${where}: expected a source record.`);
  const allowed = Object.keys(shape).map((key) => key.endsWith("?") ? key.slice(0, -1) : key);
  if (Object.keys(data).some((key) => !allowed.includes(key))) throw new Error(`${where}: report has unknown source fields.`);
  for (const [key, kind] of Object.entries(shape)) {
    const optional = key.endsWith("?");
    const field = optional ? key.slice(0, -1) : key;
    // An omitted optional field may be named like an inherited object property.
    if (optional && (!Object.hasOwn(data, field) || data[field] === undefined)) continue;
    reportValue(kind, data[field], `${where}.${field}`);
  }
}
/** Neutral world records are distinct from app families and never receive app variant/failure fanout. */
const RECORDS = {
  focus: { shape: { "endsAt?": "date", "pausedLeftMs?": "integer" }, value: {} },
  awake: { shape: { on: "boolean", "endsAt?": "date" }, value: { on: false } },
  sun: { shape: { on: "boolean", "tickedAt?": "date" }, value: { on: false } },
  lightsTimer: { shape: { "offAt?": "date" }, value: {} },
} as const;

/** Literal property names are inert; spreads and computed names cannot prove a property's absence. */
function propertyName(property: ts.ObjectLiteralElementLike): string | undefined {
  const name = property.name;
  return name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : undefined;
}
/** Shape shorthand is a named value; cadence shorthand remains visible to the explicit-cadence check. */
function closedSourceProperty(property: ts.ObjectLiteralElementLike): boolean {
  return propertyName(property) !== undefined && (ts.isPropertyAssignment(property) || ts.isMethodDeclaration(property) || ts.isShorthandPropertyAssignment(property) && ["shape", "cadenceMs", "name"].includes(property.name.text) && property.objectAssignmentInitializer === undefined);
}
/** Inert source declaration parsing proves omission without executing a fetch or a source factory. */
function declaredSpec(declaration: MappingCitation, factory: string, name: string): ts.ObjectLiteralExpression {
  const matches: ts.ObjectLiteralExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === factory && node.arguments.length === 1) {
      const spec = node.arguments[0];
      if (spec !== undefined && ts.isObjectLiteralExpression(spec)) {
        const named = spec.properties.find((property) => ts.isPropertyAssignment(property) && propertyName(property) === "name" && ts.isStringLiteral(property.initializer) && property.initializer.text === name);
        if (named !== undefined) matches.push(spec);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(declaration.file, declaration.quote, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
  const [spec] = matches;
  if (matches.length !== 1 || spec === undefined || spec.properties.some((property) => !closedSourceProperty(property))) throw new Error("Source declaration needs one closed authored source specification.");
  return spec;
}
/** Analyze only the supplied source text: declaration binding never resolves modules or reads live files. */
function sourceBindingProgram(syntax: ts.SourceFile): ts.Program {
  const sameFile = (file: string): boolean => file === syntax.fileName || file === `/${syntax.fileName}`;
  const host: ts.CompilerHost = {
    getSourceFile: (file) => sameFile(file) ? syntax : undefined,
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => { throw new Error("Source provenance analysis never emits files."); },
    getCurrentDirectory: () => "",
    getDirectories: () => [],
    fileExists: sameFile,
    readFile: (file) => sameFile(file) ? syntax.text : undefined,
    getCanonicalFileName: (file) => file,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
  };
  return ts.createProgram([syntax.fileName], { noLib: true, noResolve: true, noEmit: true, target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext }, host);
}
/** The actual callee must be the unmodified core import, not a same-spelled wrapper or a local shadow. */
function coreSourceBinding(syntax: ts.SourceFile, call: ts.CallExpression): void {
  const checker = sourceBindingProgram(syntax).getTypeChecker();
  const callee = call.expression;
  const symbol = checker.getSymbolAtLocation(callee);
  const imported = symbol?.declarations?.length === 1 ? symbol.declarations[0] : undefined;
  const clause = imported !== undefined && ts.isImportSpecifier(imported) ? imported.parent.parent : undefined;
  const declaration = clause !== undefined && ts.isImportClause(clause) ? clause.parent : undefined;
  /** Unsupported binding forms share one stable admission reason. */
  function badBinding(): never { throw new Error("The default-cadence callee must be bound to defineSource from @liquideck/core without a local declaration."); }
  if (!ts.isIdentifier(callee) || symbol === undefined || imported === undefined || !ts.isImportSpecifier(imported) || imported.isTypeOnly || clause === undefined || !ts.isImportClause(clause) || clause.phaseModifier === ts.SyntaxKind.TypeKeyword || declaration === undefined || !ts.isImportDeclaration(declaration) || !ts.isStringLiteral(declaration.moduleSpecifier) || declaration.moduleSpecifier.text !== "@liquideck/core" || (imported.propertyName ?? imported.name).text !== "defineSource") badBinding();
  // Module bindings must be unique. Nested names are checked by symbol below,
  // so a parameter with the same spelling cannot masquerade as an import write.
  const bindsName = (name: ts.Node | undefined): boolean => name !== undefined && (ts.isIdentifier(name) ? name.text === symbol.name : ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name) ? name.elements.some((element) => ts.isBindingElement(element) && bindsName(element.name)) : false);
  let imports = 0;
  for (const statement of syntax.statements) {
    if (ts.isImportDeclaration(statement) && statement.importClause !== undefined) {
      const names = statement.importClause;
      if (bindsName(names.name)) imports++;
      if (names.namedBindings !== undefined) imports += ts.isNamedImports(names.namedBindings) ? names.namedBindings.elements.filter((entry) => bindsName(entry.name)).length : bindsName(names.namedBindings.name) ? 1 : 0;
    }
    if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((entry) => bindsName(entry.name)) || (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement) || ts.isImportEqualsDeclaration(statement)) && bindsName(statement.name)) badBinding();
  }
  if (imports !== 1) badBinding();
  // Assignment targets can be nested patterns. Property keys are reads;
  // shorthand targets need their value symbol rather than the property symbol.
  const writes = (target: ts.Node): boolean => {
    if (ts.isIdentifier(target)) return checker.getSymbolAtLocation(target) === symbol;
    if (ts.isShorthandPropertyAssignment(target)) return checker.getShorthandAssignmentValueSymbol(target) === symbol;
    if (ts.isParenthesizedExpression(target) || ts.isAsExpression(target) || ts.isTypeAssertionExpression(target) || ts.isNonNullExpression(target) || ts.isSpreadElement(target) || ts.isSpreadAssignment(target)) return writes(target.expression);
    if (ts.isPropertyAssignment(target)) return writes(target.initializer);
    if (ts.isArrayLiteralExpression(target)) return target.elements.some(writes);
    if (ts.isObjectLiteralExpression(target)) return target.properties.some(writes);
    return ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken && writes(target.left);
  };
  const visit = (node: ts.Node): void => {
    const assignment = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && writes(node.left);
    const update = (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) && writes(node.operand);
    const loop = (ts.isForInStatement(node) || ts.isForOfStatement(node)) && !ts.isVariableDeclarationList(node.initializer) && writes(node.initializer);
    if (assignment || update || loop) throw new Error("The default-cadence factory import cannot be rebound.");
    ts.forEachChild(node, visit);
  };
  visit(syntax);
}
/** Whole-file syntax establishes a unique direct declaration at the citation, never a comment or nested dead copy. */
function defaultSourceSpec(declaration: MappingCitation, text: string, name: string): ts.ObjectLiteralExpression {
  const diagnostics = ts.transpileModule(text, { fileName: declaration.file, reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve } }).diagnostics ?? [];
  if (diagnostics.length !== 0) throw new Error("Default-cadence source file has parse diagnostics.");
  const syntax = ts.createSourceFile(declaration.file, text, ts.ScriptTarget.Latest, true, declaration.file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "defineSource" && syntax.getLineAndCharacterOfPosition(node.getStart(syntax)).line + 1 === declaration.firstLine) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(syntax);
  const [call] = calls;
  if (calls.length !== 1 || call === undefined) throw new Error("The cited line must identify one unique direct source call.");
  const binding = call.parent;
  const statement = ts.isVariableDeclaration(binding) && ts.isVariableDeclarationList(binding.parent) ? binding.parent.parent : undefined;
  if (!ts.isVariableDeclaration(binding) || binding.initializer !== call || statement === undefined || !ts.isVariableStatement(statement) || statement.parent !== syntax || !statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) throw new Error("Default cadence requires a direct exported source at the cited line.");
  coreSourceBinding(syntax, call);
  const spec = call.arguments[0];
  if (call.arguments.length !== 1 || spec === undefined || !ts.isObjectLiteralExpression(spec) || spec.properties.some((property) => !closedSourceProperty(property))) throw new Error("Source declaration needs one closed authored source specification.");
  const names = spec.properties.filter((property) => propertyName(property) === "name");
  const named = names[0];
  if (names.length !== 1 || named === undefined || !ts.isPropertyAssignment(named) || !ts.isStringLiteral(named.initializer) || named.initializer.text !== name) throw new Error("Default-cadence declaration does not name the loaded source.");
  return spec;
}
/** Retained evidence is closed data, not permission to consult a framework path during recovery. */
function defaultCadenceEvidence(raw: unknown): DefaultCadenceEvidence {
  closed(raw, ["sourceText", "framework"], "retained default cadence");
  const framework = cadenceCitation(raw["framework"]);
  if (typeof raw["sourceText"] !== "string" || framework.file !== FRAMEWORK_CADENCE_FILE) throw new Error("Malformed retained framework cadence evidence.");
  return { sourceText: raw["sourceText"], framework };
}
/**
 * Decode the source identity and its optional retained provenance without widening public Reading evidence.
 * @internal
 */
export function parseMappedSourceInspection(raw: unknown): MappedSourceInspection {
  const hasDefault = isRecord(raw) && Object.hasOwn(raw, "defaultCadence");
  const hasShape = isRecord(raw) && Object.hasOwn(raw, "keptShape");
  closed(raw, ["name", "reading", ...(hasDefault ? ["defaultCadence"] : []), ...(hasShape ? ["keptShape"] : [])], "retained source inspection");
  if (typeof raw["name"] !== "string") throw new Error("Malformed retained source inspection identity.");
  return { name: raw["name"], reading: parseSourceInspection(raw["reading"]), ...(hasDefault ? { defaultCadence: defaultCadenceEvidence(raw["defaultCadence"]) } : {}), ...(hasShape ? { keptShape: keptShapeEvidence(raw["keptShape"]) } : {}) };
}
/** A quote must identify the same exact bytes both at admission and in the retained full-file proof. */
function verifyCitationText(cite: MappingCitation, text: string): void {
  if (createHash("sha256").update(text).digest("hex") !== cite.sha256 || text.split("\n").slice(cite.firstLine - 1, cite.firstLine - 1 + cite.quote.split("\n").length).join("\n") !== cite.quote) throw new Error("Mapping citation differs from the frozen authored source/test or framework.");
}
/** Check the retained default witness and full-file omission proof; authored numeric witnesses retain their existing checks. */
function frameworkCadence(cadence: MappingCitation, value: unknown, declaration: MappingCitation, name: string, rawEvidence: unknown): void {
  if (rawEvidence === undefined) throw new Error("Framework default cadence requires retained scoring-time provenance.");
  const evidence = defaultCadenceEvidence(rawEvidence);
  if (!isDeepStrictEqual(evidence.framework, cadence)) throw new Error("Framework default cadence differs from its retained witness.");
  const syntax = ts.createSourceFile(cadence.file, evidence.framework.quote, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const statement = syntax.statements[0];
  const constant = statement !== undefined && ts.isVariableStatement(statement) ? statement.declarationList.declarations[0] : undefined;
  if (syntax.statements.length !== 1 || constant?.name.getText(syntax) !== "DEFAULT_CADENCE_MS" || constant.initializer === undefined || !ts.isNumericLiteral(constant.initializer) || Number(constant.initializer.text.replaceAll("_", "")) !== value) throw new Error("Framework default cadence differs from its exact constant witness.");
  verifyCitationText(declaration, evidence.sourceText);
  const spec = defaultSourceSpec(declaration, evidence.sourceText, name);
  if (spec.properties.some((property) => propertyName(property) === "cadenceMs")) throw new Error("Framework default cadence cannot replace an explicit authored cadence.");
}
/** Only scoring-time admission reads cited files; post-seal callers receive detached evidence instead. */
async function readCitedText(cite: MappingCitation, project: string, framework = false): Promise<string> {
  let target = framework ? fileURLToPath(new URL("../../", import.meta.url)) : project;
  for (const part of cite.file.split("/")) {
    target = join(target, part);
    if ((await lstat(target)).isSymbolicLink()) throw new Error("Mapping citations must not traverse links.");
  }
  const text = await readFile(target, "utf8");
  verifyCitationText(cite, text);
  return text;
}

/** Kept initial data is closed authored syntax, not an evaluated expression or a supplied app report. */
function declarationData(node: ts.Expression): unknown {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text.replaceAll("_", ""));
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isIdentifier(node) && node.text === "undefined") return undefined;
  if (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand) && (node.operator === ts.SyntaxKind.MinusToken || node.operator === ts.SyntaxKind.PlusToken)) return (node.operator === ts.SyntaxKind.MinusToken ? -1 : 1) * Number(node.operand.text.replaceAll("_", ""));
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((element) => declarationData(element));
  if (ts.isObjectLiteralExpression(node)) {
    const fields = node.properties.map((property): [string, unknown] => {
      const name = propertyName(property);
      if (!ts.isPropertyAssignment(property) || name === undefined || ["__proto__", "constructor", "prototype"].includes(name)) throw new Error("Kept initial data requires closed literal fields.");
      return [name, declarationData(property.initializer)];
    });
    if (new Set(fields.map(([name]) => name)).size !== fields.length) throw new Error("Kept initial data repeats a field.");
    return Object.fromEntries(fields);
  }
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Date" && node.arguments?.length === 1) {
    const argument = node.arguments[0];
    if (argument !== undefined && ts.isStringLiteral(argument) && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(argument.text)) {
      const date = new Date(argument.text);
      if (Number.isFinite(date.getTime())) return date;
    }
  }
  throw new Error("Kept initial data must be explicit inert literal syntax.");
}
/** Retained shape provenance is closed data, never a path or permission to execute source. */
function keptShapeEvidence(raw: unknown): KeptShapeEvidence {
  closed(raw, ["sourceText"], "retained kept shape");
  if (typeof raw["sourceText"] !== "string") throw new Error("Malformed retained kept shape source text.");
  return { sourceText: raw["sourceText"] };
}
/** Resolve only an immutable, unshadowed same-file name; all other declaration data remains literal-only. */
function namedKeptShape(name: string, declaration: MappingCitation, rawEvidence: unknown): unknown {
  if (rawEvidence === undefined) throw new Error("Named kept shape requires retained scoring-time provenance.");
  const { sourceText } = keptShapeEvidence(rawEvidence);
  verifyCitationText(declaration, sourceText);
  const syntax = ts.createSourceFile(declaration.file, sourceText, ts.ScriptTarget.Latest, true, declaration.file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const program = sourceBindingProgram(syntax);
  if (program.getSyntacticDiagnostics(syntax).length !== 0) throw new Error("Kept shape source file has parse diagnostics.");
  // Binding names include patterns and inner scopes. Property keys and ordinary
  // references do not declare a value, so they cannot count as shadowing.
  const bindsName = (binding: ts.BindingName | undefined): boolean => binding !== undefined && (ts.isIdentifier(binding) ? binding.text === name : binding.elements.some((element) => ts.isBindingElement(element) && bindsName(element.name)));
  const declarations: ts.Node[] = [];
  const imports: ts.Node[] = [];
  const collect = (node: ts.Node): void => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && bindsName(node.name)) declarations.push(node);
    if ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isClassDeclaration(node) || ts.isClassExpression(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) && node.name !== undefined && ts.isIdentifier(node.name) && node.name.text === name) declarations.push(node);
    if ((ts.isImportClause(node) || ts.isImportSpecifier(node) || ts.isNamespaceImport(node) || ts.isImportEqualsDeclaration(node)) && node.name?.text === name) imports.push(node);
    ts.forEachChild(node, collect);
  };
  collect(syntax);
  if (imports.length !== 0) throw new Error("Kept shape name cannot be imported.");
  const topLevel = declarations.filter((node) => ts.isVariableDeclaration(node) && ts.isVariableDeclarationList(node.parent) && ts.isVariableStatement(node.parent.parent) && node.parent.parent.parent === syntax || node.parent === syntax);
  if (topLevel.length > 1) throw new Error("Kept shape name needs one unique top-level declaration.");
  const binding = topLevel[0];
  if (binding === undefined || !ts.isVariableDeclaration(binding) || !ts.isVariableDeclarationList(binding.parent) || (binding.parent.flags & ts.NodeFlags.Const) === 0) throw new Error("Kept shape name must identify a same-file top-level const declaration.");
  if (!ts.isIdentifier(binding.name)) throw new Error("Kept shape name requires a plain const declaration, without destructuring.");
  if (declarations.length !== 1) throw new Error("Kept shape name cannot be shadowed anywhere in its file.");
  // With every competing binding excluded, matching assignment targets by name
  // is unambiguous, including destructuring, compound assignments and loop writes.
  const writes = (target: ts.Node): boolean => {
    if (ts.isIdentifier(target)) return target.text === name;
    if (ts.isShorthandPropertyAssignment(target)) return target.name.text === name;
    if (ts.isParenthesizedExpression(target) || ts.isAsExpression(target) || ts.isTypeAssertionExpression(target) || ts.isNonNullExpression(target) || ts.isSpreadElement(target) || ts.isSpreadAssignment(target)) return writes(target.expression);
    if (ts.isPropertyAssignment(target)) return writes(target.initializer);
    if (ts.isArrayLiteralExpression(target)) return target.elements.some(writes);
    if (ts.isObjectLiteralExpression(target)) return target.properties.some(writes);
    return ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken && writes(target.left);
  };
  const checkWrites = (node: ts.Node): void => {
    const assignment = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && writes(node.left);
    const update = (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) && writes(node.operand);
    const loop = (ts.isForInStatement(node) || ts.isForOfStatement(node)) && !ts.isVariableDeclarationList(node.initializer) && writes(node.initializer);
    if (assignment || update || loop) throw new Error("Kept shape constant cannot be reassigned.");
    ts.forEachChild(node, checkWrites);
  };
  checkWrites(syntax);
  let literal = binding.initializer;
  if (literal !== undefined && ts.isAsExpression(literal) && ts.isTypeReferenceNode(literal.type) && ts.isIdentifier(literal.type.typeName) && literal.type.typeName.text === "const" && literal.type.typeArguments === undefined) literal = literal.expression;
  try {
    if (literal !== undefined) return declarationData(literal);
  } catch {
    // The shape-specific reason preserves the unchanged initial-data parser's contract.
  }
  throw new Error("Kept shape constant requires literal syntax, optionally wrapped once in as const.");
}
/** Shape and initial value are taken from the same named kept-source declaration, never a fixed record vocabulary. */
function keptInitial(declaration: MappingCitation, actual: RuntimeSource, shapeEvidence: unknown): unknown {
  const spec = declaredSpec(declaration, "defineKeptSource", actual.name);
  const properties = new Map(spec.properties.map((property): [string, ts.Expression] => {
    const name = propertyName(property);
    if (ts.isShorthandPropertyAssignment(property) && name === "shape") return [name, property.name];
    if (!ts.isPropertyAssignment(property) || name === undefined) throw new Error("A kept declaration requires literal fields.");
    return [name, property.initializer];
  }));
  const shape = properties.get("shape"); const initial = properties.get("initial");
  if (shapeEvidence !== undefined && (shape === undefined || !ts.isIdentifier(shape))) throw new Error("Only kept sources with named shapes may retain kept-shape evidence.");
  const shapeValue = shape === undefined ? undefined : ts.isIdentifier(shape) ? namedKeptShape(shape.text, declaration, shapeEvidence) : declarationData(shape);
  if (shape === undefined || initial === undefined || !isDeepStrictEqual(shapeValue, actual.shape)) throw new Error("Kept declaration shape differs from the loaded source.");
  const value = declarationData(initial);
  reportValue(actual.shape, value, actual.name);
  return value;
}

/** Corpus readers take page roles from the same pinned mapping bytes as the observer. */
export function wholeDeckPageRoles(raw: unknown): { readonly Work: string; readonly Home: string } {
  if (!isRecord(raw)) throw new Error("Missing mapping page roles.");
  closed(raw["pages"], ["Work", "Home"], "page roles");
  const pages = raw["pages"];
  if (typeof pages["Work"] !== "string" || typeof pages["Home"] !== "string" || pages["Work"] === "" || pages["Home"] === "" || pages["Work"] === pages["Home"]) throw new Error("Page roles need distinct authored identities.");
  return { Work: pages["Work"], Home: pages["Home"] };
}

/** The same fixed admission clock checks every literal variant before a question uses its own context. */
export function mappedWholeDeckReport(source: MappedSource, variant: string, clock: TranslationClock): unknown {
  const input = source.purpose === "app" && source.family !== "record" ? wholeDeckDeclaredReports()[source.family][variant] : source.purpose === "kept" ? source.initial : source.purpose !== "app" ? RECORDS[source.purpose].value : undefined;
  if (input === undefined) throw new Error("Missing declared source variant.");
  return translateReport(source.plan, input, clock).value;
}

/**
 * Admission proves exact output equality to an inert plan and complete raw
 * input accounting. The operator separately reviews the plan/source relation;
 * a hash of a quote alone cannot establish arbitrary transform semantics.
 */
export function validateWholeDeckMapping(raw: unknown, loaded: readonly RuntimeSource[], inspections?: readonly MappedSourceInspection[], scoringEvidence: ReadonlyMap<string, ScoringSourceEvidence> = new Map()): WholeDeckMapping {
  closed(raw, ["contract", "pages", "layout", "sources"], "whole-deck");
  const pageRoles = wholeDeckPageRoles(raw);
  const pages = { Work: pageRoles.Work, Home: pageRoles.Home };
  const layout = citation(raw["layout"]);
  if (!layout.file.startsWith("src/") || ![pages.Work, pages.Home].every((name) => citedScalars(layout).includes(name))) throw new Error("Page identities lack authored literal provenance.");
  if (raw["contract"] !== WHOLE_DECK_CONTRACT || !Array.isArray(raw["sources"]) || raw["sources"].length !== loaded.length || loaded.length === 0) throw new Error("Mapping must name this contract and every loaded source exactly once.");
  const declared = wholeDeckDeclaredReports();
  const seen = new Set<string>();
  const coverage = new Map<string, Set<string>>();
  const taskDelivery = new Map<string, Set<string>>();
  const sources = raw["sources"].map((entry: unknown): MappedSource => {
    const kept = isRecord(entry) && entry["kind"] === "kept";
    closed(entry, ["family", "purpose", "plan", "name", "shape", "cadenceMs", "cadence", "keep", "declaration", "variants", ...(kept ? ["kind"] : [])], "source");
    const actual = loaded.find((source) => source.name === entry["name"]);
    const keep = entry["keep"];
    if (keep !== null && (typeof keep !== "number" || !Number.isSafeInteger(keep) || keep < 1 || keep >= Number.MAX_SAFE_INTEGER)) throw new Error("Malformed declared source kind/retention.");
    if (actual === undefined || actual.keep !== undefined && keep !== actual.keep || seen.has(actual.name) || !isDeepStrictEqual(entry["shape"], actual.shape)) throw new Error("Mapping source identity/shape does not match a unique loaded source.");
    const declaration = citation(entry["declaration"]);
    if (!declaration.file.startsWith("src/")) throw new Error("A source declaration must cite src/.");
    let cadence: MappingCitation | null = null;
    if (kept) {
      if (keep !== null || entry["cadenceMs"] !== null || entry["cadence"] !== null || entry["purpose"] !== "kept") throw new Error("Kept sources cannot have app purposes, retention or polling cadence.");
    } else if (keep === null) {
      cadence = cadenceCitation(entry["cadence"]);
      if (cadence.file === FRAMEWORK_CADENCE_FILE) frameworkCadence(cadence, entry["cadenceMs"], declaration, actual.name, inspections?.find((inspection) => inspection.name === actual.name)?.defaultCadence ?? scoringEvidence.get(actual.name)?.defaultCadence);
      if (!(cadence.file.startsWith("src/") || cadence.file === FRAMEWORK_CADENCE_FILE) || typeof entry["cadenceMs"] !== "number" || !Number.isSafeInteger(entry["cadenceMs"]) || entry["cadenceMs"] <= 0 || !citedScalars(cadence).includes(entry["cadenceMs"])) throw new Error("Source cadence differs from cited authored numeric syntax.");
    } else if (entry["cadenceMs"] !== null || entry["cadence"] !== null) throw new Error("Feeds do not have a polling cadence.");
    const shapeEvidence = inspections?.find((inspection) => inspection.name === actual.name)?.keptShape ?? scoringEvidence.get(actual.name)?.keptShape;
    if (!kept && shapeEvidence !== undefined) throw new Error("Only kept sources with named shapes may retain kept-shape evidence.");
    const initial = kept ? keptInitial(declaration, actual, shapeEvidence) : undefined;
    if (inspections !== undefined) {
      const record = inspections.find((inspection) => inspection.name === actual.name);
      if (record === undefined) throw new Error("Mapping lacks public source-kind admission evidence.");
      const inspected = parseMappedSourceInspection(record);
      if (inspected.defaultCadence !== undefined && cadence?.file !== FRAMEWORK_CADENCE_FILE) throw new Error("Only framework-default sources may retain default-cadence evidence.");
      const reading = inspected.reading;
      if (reading.clock.getTime() !== deckInstant().getTime()) throw new Error("Source-inspection clock differs from the fixed declared local setup.");
      if (kept) {
        if (reading.kind !== "kept" || !isDeepStrictEqual(reading.before, initial) || !isDeepStrictEqual(reading.after, initial)) throw new Error("Kept source kind/initial data differs from its declaration and public recording Reading.");
      } else if (keep === null ? reading.kind !== "polled" : reading.kind !== "feed" || reading.retained !== keep || reading.delivered !== keep + 1) throw new Error("Mapping source kind/retention differs from its actual public recording Reading.");
    }
    seen.add(actual.name);
    const purpose = entry["purpose"];
    if (purpose !== "app" && purpose !== "focus" && purpose !== "awake" && purpose !== "sun" && purpose !== "lightsTimer" && purpose !== "kept") throw new Error("Unknown source purpose.");
    const app = WHOLE_DECK_FAMILIES.find((name) => name === entry["family"]);
    const family = purpose === "app" ? app : entry["family"] === "record" ? "record" : undefined;
    if (family === undefined || !isRecord(entry["variants"])) throw new Error("Malformed source family/purpose/variants.");
    if (purpose === "kept" && !kept) throw new Error("A kept purpose requires the kept source kind.");
    if (purpose !== "app" && purpose !== "kept" && (keep !== null || !isDeepStrictEqual(actual.shape, RECORDS[purpose].shape))) throw new Error("A deck-owned record must match its reviewed neutral record shape.");
    const plan = parseTranslationPlan(entry["plan"], family);
    validateOptionalReads(plan, actual.shape);
    const inputs = family !== "record" ? declared[family] : purpose === "kept" ? { Normal: initial } : purpose !== "app" ? { Normal: RECORDS[purpose].value } : {};
    if (!isDeepStrictEqual(Object.keys(entry["variants"]).sort(), Object.keys(inputs).sort())) throw new Error("Mapping must preserve the fixed family variants.");
    const variants: Record<string, Report> = {};
    for (const [name, report] of Object.entries(entry["variants"])) {
      closed(report, ["value", "citations"], "report");
      if (!Array.isArray(report["citations"]) || report["citations"].length === 0) throw new Error("A report needs authored fixture citations.");
      const value = decodeValue(report["value"]);
      if (keep === null) reportValue(actual.shape, value, `${actual.name}.${name}`);
      else {
        if (!Array.isArray(value) || value.length === 0 || value.length > keep) throw new Error("Feed reports must supply an explicit bounded event sequence.");
        value.forEach((event: unknown) => { reportValue(actual.shape, event, `${actual.name}.${name}`); });
      }
      const input = inputs[name];
      const translated = translateReport(plan, input, { start: deckInstant(), report: deckInstant() });
      if (!isDeepStrictEqual(value, translated.value)) throw new Error(`Mapped report differs from its authored translation plan: ${family}.${name}.`);
      if (purpose === "app" && translated.consumed.size === 0) throw new Error("An app handle cannot disguise an unbound deck-owned record.");
      if (purpose !== "app" && !isDeepStrictEqual(value, purpose === "kept" ? initial : RECORDS[purpose].value)) throw new Error("Owned records must begin with the cited neutral initial report.");
      const key = `${family}.${name}`;
      const covered = coverage.get(key) ?? new Set<string>();
      coverage.set(key, covered);
      for (const path of translated.consumed) covered.add(path);
      if (family === "omnifocus") {
        const delivered = taskDelivery.get(name) ?? new Set<string>();
        for (const path of translated.delivered) delivered.add(path);
        for (const path of translated.membership) delivered.add(path);
        taskDelivery.set(name, delivered);
      }
      variants[name] = { value, citations: report["citations"].map(citation) };
    }
    return { family, purpose, plan, ...(kept ? { kind: "kept" as const, initial } : {}), name: actual.name, shape: actual.shape, cadenceMs: !kept && keep === null ? Number(entry["cadenceMs"]) : null, cadence, keep, declaration, variants };
  });
  for (const family of WHOLE_DECK_FAMILIES) {
    for (const [name, value] of Object.entries(declared[family])) {
      const covered = coverage.get(`${family}.${name}`);
      if (family === "omnifocus" && leaves(value).some((path) => path[0] === "tasks" && typeof path[1] === "number" && !taskDelivery.get(name)?.has(JSON.stringify(path)))) throw new Error("Complete task delivery provenance is required; predicates and other groups' exclusions cannot replace task payloads.");
      if (covered === undefined || leaves(value).some((path) => !covered.has(JSON.stringify(path)))) throw new Error(`Mapping omits declared ${family}.${name} data; task lists cannot be replaced by counts.`);
    }
  }
  if (inspections !== undefined && (inspections.length !== loaded.length || new Set(inspections.map((inspection) => inspection.name)).size !== loaded.length)) throw new Error("Every actual exported source needs exactly one retained public inspection.");
  if (sources.some((source) => source.family === "omnifocus" && source.keep !== null)) throw new Error("RT23 requires an actual OmniFocus fetch whose first failure carries the specified message; a feed cannot stand in for it.");
  return { contract: WHOLE_DECK_CONTRACT, pages: { Work: pages.Work, Home: pages.Home }, layout, sources };
}

/** Verify frozen authored/framework quotations and public readings before returning detached mapping bytes. */
export async function readWholeDeckMapping(file: string, project: string, loaded: LoadedDeck): Promise<WholeDeckMappingAdmission> {
  const inside = relative(await realpath(project), await realpath(file));
  const info = await lstat(file);
  if (!isAbsolute(file) || inside !== ".." && !inside.startsWith("../") && !isAbsolute(inside) || !info.isFile() || info.isSymbolicLink()) throw new Error("The mapping must be a regular observer file outside the study project.");
  const bytes = await readFile(file, "utf8");
  const raw: unknown = JSON.parse(bytes);
  closed(raw, ["contract", "pages", "layout", "sources"], "whole-deck");
  const evidence = new Map<string, ScoringSourceEvidence>();
  if (Array.isArray(raw["sources"])) for (const entry of raw["sources"]) {
    if (!isRecord(entry)) continue;
    if (entry["kind"] === "kept") {
      const declaration = citation(entry["declaration"]);
      const spec = declaredSpec(declaration, "defineKeptSource", String(entry["name"]));
      const shape = spec.properties.find((property) => propertyName(property) === "shape");
      if (shape !== undefined && (ts.isPropertyAssignment(shape) && ts.isIdentifier(shape.initializer) || ts.isShorthandPropertyAssignment(shape))) {
        evidence.set(String(entry["name"]), { keptShape: { sourceText: await readCitedText(declaration, project) } });
      }
    }
    if (!isRecord(entry["cadence"]) || entry["cadence"]["file"] !== FRAMEWORK_CADENCE_FILE) continue;
    if (typeof entry["name"] !== "string") throw new Error("A default-cadence source needs its loaded identity.");
    const declaration = citation(entry["declaration"]);
    if (!declaration.file.startsWith("src/")) throw new Error("A source declaration must cite src/.");
    const framework = cadenceCitation(entry["cadence"]);
    const [sourceText] = await Promise.all([readCitedText(declaration, project), readCitedText(framework, project, true)]);
    evidence.set(entry["name"], { ...evidence.get(entry["name"]), defaultCadence: { sourceText, framework } });
  }
  const mapping = validateWholeDeckMapping(raw, loaded.sources, undefined, evidence);
  for (const source of mapping.sources) {
    if (!source.declaration.file.startsWith("src/")) throw new Error("A source declaration must cite src/.");
    for (const cite of [mapping.layout, source.declaration, ...(source.cadence === null ? [] : [source.cadence]), ...planCitations(source.plan), ...Object.values(source.variants).flatMap((report) => report.citations)]) {
      await readCitedText(cite, project, cite === source.cadence && cite.file === FRAMEWORK_CADENCE_FILE);
    }
  }
  if (loaded.inspectSource === undefined) throw new Error("Whole-deck mapping admission requires public recording source inspection support.");
  const inspections: MappedSourceInspection[] = [];
  for (const mapped of mapping.sources) {
    const source = loaded.sources.find((entry) => entry.name === mapped.name);
    if (source === undefined) throw new Error("Mapped source disappeared before public inspection.");
    const normal = mapped.variants["Normal"]?.value;
    const event: unknown = mapped.keep === null ? null : Array.isArray(normal) ? normal[0] : undefined;
    const reading = parseSourceInspection(await inScoringZone(() => {
      if (loaded.inspectSource === undefined) throw new Error("Source inspector disappeared during admission.");
      return loaded.inspectSource(source, mapped.keep, event);
    }));
    if (reading.kind === "feed" && mapped.keep !== null && Array.isArray(reading.after)) {
      for (const received of reading.after) {
        if (!isRecord(received) || !isRecord(event)) throw new Error("Malformed admitted feed event.");
        const withoutStamp = (value: Readonly<Record<string, unknown>>) => Object.fromEntries(Object.entries(value).filter(([key]) => key !== "at" && key !== "seq"));
        if (!isDeepStrictEqual(withoutStamp(received), withoutStamp(event))) throw new Error("Source inspection did not retain the actual mapped feed event.");
      }
    }
    inspections.push({ name: source.name, reading, ...evidence.get(source.name) });
  }
  validateWholeDeckMapping(JSON.parse(bytes), loaded.sources, inspections);
  return { mapping, bytes, inspections, sha256: createHash("sha256").update(bytes).digest("hex") };
}

