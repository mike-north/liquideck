/**
 * Build-time identities for reaction reads. Runtime function text loses captured
 * helpers and constants; hashing a whole deck would instead reset an unchanged
 * reading whenever an unrelated key or entry action changes. The compiler's
 * symbols let this module follow just the definitions a reading refers to.
 * No user module is executed here, and the compiler stays in the build tool.
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { dirname, relative } from "node:path";
import ts from "typescript";

/** One build's syntax and symbols, reused for every module esbuild loads. */
interface ReadingIdentities {
  /** Stamp the read identity and authored default name, or return undefined without a reaction. */
  stamp(path: string): string | undefined;
}

/** Resolve an authored callable without executing factories or property getters. */
function callable(node: ts.Node, checker: ts.TypeChecker, fixed: (declaration: ts.Declaration, symbol: ts.Symbol) => boolean, seen = new Set<ts.Node>()): ts.Node | undefined {
  if (seen.has(node)) return undefined;
  seen.add(node);
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return node;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return callable(node.expression, checker, fixed, seen);
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    let symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
    if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    const declaration = symbol?.valueDeclaration;
    if (declaration !== undefined && symbol !== undefined && fixed(declaration, symbol)) {
      if ((ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration)) && declaration.initializer !== undefined) return callable(declaration.initializer, checker, fixed, seen);
      return ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration) ? callable(declaration, checker, fixed, seen) : undefined;
    }
  }
  return undefined;
}

/** Follow a spec variable without executing factories; unresolved reads carry no identity. */
function readOf(node: ts.Expression, checker: ts.TypeChecker, fixed: (declaration: ts.Declaration, symbol: ts.Symbol) => boolean, seen = new Set<ts.Node>()): ts.Node | undefined {
  if (seen.has(node)) return undefined;
  seen.add(node);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return readOf(node.expression, checker, fixed, seen);
  if (ts.isObjectLiteralExpression(node)) {
    const property = [...node.properties].reverse().find(part => ts.isSpreadAssignment(part) || ((ts.isIdentifier(part.name) || ts.isStringLiteral(part.name)) && part.name.text === "read"));
    if (property !== undefined && !ts.isSpreadAssignment(property)) {
      if (ts.isPropertyAssignment(property)) return callable(property.initializer, checker, fixed);
      if (ts.isShorthandPropertyAssignment(property)) return callable(property.name, checker, fixed);
      return callable(property, checker, fixed);
    }
  }
  if (ts.isIdentifier(node)) {
    const symbol = checker.getSymbolAtLocation(node);
    const declaration = symbol?.valueDeclaration;
    if (symbol !== undefined && declaration !== undefined && fixed(declaration, symbol) && ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined) return readOf(declaration.initializer, checker, fixed, seen);
  }
  return undefined;
}

/**
 * Make identities for a build's reaction reads, including local/imported
 * helpers and captured constants. Imported package declarations remain an
 * opaque boundary identified by their resolved package path and declaration.
 *
 * @param deckModule - The build's absolute entry path.
 * @returns A source stamper sharing one compiler program.
 *
 * @internal
 */
export function readingIdentities(deckModule: string): ReadingIdentities {
  const options: ts.CompilerOptions = { allowJs: true, noLib: true, types: [], target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext };
  const program = ts.createProgram([deckModule], options);
  const checker = program.getTypeChecker();
  const printer = ts.createPrinter({ removeComments: true });
  const core = ts.resolveModuleName("@liquideck/core", deckModule, options, ts.sys).resolvedModule?.resolvedFileName;
  const corePath = core === undefined ? undefined : realpathSync(core);
  const deckDir = dirname(deckModule);

  /** Resolve aliases once so writes and captured references share symbol identity. */
  const resolved = (symbol: ts.Symbol): ts.Symbol => (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
  /** Assignment to a binding invalidates declaration-only evidence; property mutation is outside this analysis. */
  const reassigned = new Set<ts.Symbol>();
  const target = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      if (symbol !== undefined) reassigned.add(resolved(symbol));
    } else if (ts.isParenthesizedExpression(node) || ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) target(node.expression);
    else if (ts.isArrayLiteralExpression(node)) for (const part of node.elements) target(part);
    else if (ts.isObjectLiteralExpression(node)) for (const part of node.properties) {
      if (ts.isShorthandPropertyAssignment(part)) target(part.name);
      else if (ts.isPropertyAssignment(part)) target(part.initializer);
      else if (ts.isSpreadAssignment(part)) target(part.expression);
    }
  };
  const writes = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) target(node.left);
    if ((ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) || ts.isPostfixUnaryExpression(node)) target(node.operand);
    if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) target(node.initializer);
    ts.forEachChild(node, writes);
  };
  for (const file of program.getSourceFiles()) if (!file.isDeclarationFile) writes(file);

  /** A pattern obtains its value from the enclosing declaration, not its individual binding element. */
  const bindingOwner = (element: ts.BindingElement): ts.VariableDeclaration | ts.ParameterDeclaration | undefined => {
    let node: ts.Node = element.parent;
    while (!ts.isSourceFile(node)) {
      if (ts.isVariableDeclaration(node) || ts.isParameter(node)) return node;
      node = node.parent;
    }
    return undefined;
  };
  /** Only fixed declarations can establish a captured value without interpreting execution. */
  const fixed = (declaration: ts.Declaration, symbol: ts.Symbol): boolean => {
    if (reassigned.has(symbol) || ts.isParameter(declaration)) return false;
    const owner = ts.isBindingElement(declaration) ? bindingOwner(declaration) : declaration;
    if (owner === undefined || ts.isParameter(owner)) return false;
    if (!ts.isVariableDeclaration(owner)) return true;
    return ts.isVariableDeclarationList(owner.parent) && (owner.parent.flags & ts.NodeFlags.Const) !== 0
      && (owner.initializer !== undefined || owner.getSourceFile().isDeclarationFile);
  };
  /** Function-local bindings are represented by their owned syntax, unlike module captures. */
  const enclosingFunction = (node: ts.Node): ts.Node | undefined => {
    let parent = node;
    while (!ts.isSourceFile(parent)) {
      parent = parent.parent;
      if (ts.isFunctionLike(parent)) return parent;
    }
    return undefined;
  };
  /** Property spelling may contain escapes; comparison uses the parsed field value. */
  const contractKey = (name: ts.PropertyName): string | undefined =>
    ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) ? name.text : undefined;

  /** Local parameter bindings are already represented by the enclosing syntax. */
  const contains = (outer: ts.Node, inner: ts.Node): boolean => outer.getSourceFile() === inner.getSourceFile() && outer.pos <= inner.pos && inner.end <= outer.end;
  const print = (node: ts.Node): string => printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile());
  /** Only direct core factories have known contract fields; authored wrappers retain their implementation identity. */
  const isSource = (node: ts.Node): boolean => {
    const symbol = checker.getTypeAtLocation(node).getSymbol();
    return symbol !== undefined && ["Source", "Feed", "KeptSource"].includes(symbol.getName())
      && symbol.declarations?.some(declaration => realpathSync(declaration.getSourceFile().fileName) === corePath) === true;
  };

  /** Hash dependency definitions independently of their declaration order or offsets. */
  function identity(root: ts.Node): string | undefined {
    const evidence = { known: true };
    const definitions = new Set<string>();
    const visited = new Set<ts.Symbol>();
    const follow = (node: ts.Node): void => {
      const walk = (part: ts.Node): void => {
        if (ts.isIdentifier(part)) {
          const parent = part.parent;
          const propertyName = (ts.isPropertyAccessExpression(parent) && parent.name === part) || (ts.isPropertyAssignment(parent) && parent.name === part);
          let symbol = propertyName ? undefined : ts.isShorthandPropertyAssignment(parent) ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(part);
          if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) {
            symbol = resolved(symbol);
            if (symbol.declarations === undefined || symbol.declarations.length === 0) { evidence.known = false; return; }
          }
          if (symbol !== undefined && !visited.has(symbol)) {
            visited.add(symbol);
            for (const declaration of symbol.declarations ?? []) {
              if (contains(node, declaration) && (!ts.isSourceFile(node) || enclosingFunction(declaration) !== undefined)) continue;
              if (!fixed(declaration, symbol)) { evidence.known = false; continue; }
              const file = declaration.getSourceFile();
              if (ts.isBindingElement(declaration)) {
                const owner = bindingOwner(declaration);
                if (owner === undefined || !ts.isVariableDeclaration(owner) || owner.initializer === undefined) { evidence.known = false; continue; }
                definitions.add(JSON.stringify([relative(deckDir, file.fileName), print(owner)]));
                follow(owner);
                continue;
              }
              if (ts.isVariableDeclaration(declaration) && isSource(declaration) && declaration.initializer !== undefined && ts.isCallExpression(declaration.initializer)) {
                const factory = checker.getResolvedSignature(declaration.initializer)?.declaration;
                const factoryName = factory !== undefined && ts.isFunctionDeclaration(factory) ? factory.name?.text : undefined;
                const coreFactory = factory !== undefined && realpathSync(factory.getSourceFile().fileName) === corePath
                  && factoryName !== undefined && ["defineSource", "defineFeed", "defineKeptSource"].includes(factoryName);
                const spec = declaration.initializer.arguments[0];
                if (coreFactory && spec !== undefined && ts.isObjectLiteralExpression(spec)
                  && !spec.properties.some(property => ts.isSpreadAssignment(property) || ts.isComputedPropertyName(property.name))) {
                  const fields = ["name", "shape", ...(factoryName === "defineFeed" ? ["keep"] : []), ...(factoryName === "defineKeptSource" ? ["initial"] : [])];
                  const contract = spec.properties.filter(property => property.name !== undefined && fields.includes(contractKey(property.name) ?? ""));
                  definitions.add(JSON.stringify([relative(deckDir, file.fileName), checker.getTypeAtLocation(declaration).getSymbol()?.getName(), contract.map(print)]));
                  for (const property of contract) follow(property);
                  continue;
                }
                // Unresolved contract construction is conservatively part of
                // the reading rather than silently losing its source identity.
              }
              definitions.add(JSON.stringify([relative(deckDir, file.fileName), print(declaration)]));
              if (!file.isDeclarationFile) follow(declaration);
            }
          }
        }
        ts.forEachChild(part, walk);
      };
      walk(node);
    };
    follow(root);
    return evidence.known ? createHash("sha256").update(JSON.stringify([print(root), [...definitions].sort()])).digest("hex") : undefined;
  }

  return {
    stamp(path) {
      const source = program.getSourceFile(path);
      if (source === undefined || source.isDeclarationFile || corePath === undefined) return undefined;
      const edits: { readonly at: number; readonly text: string }[] = [];
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          const declaration = checker.getResolvedSignature(node)?.declaration;
          const spec = node.arguments[0];
          if (declaration !== undefined && ts.isFunctionDeclaration(declaration) && declaration.name?.text === "reaction" && realpathSync(declaration.getSourceFile().fileName) === corePath && spec !== undefined) {
            const read = readOf(spec, checker, fixed);
            const fingerprint = read === undefined ? undefined : identity(read);
            // Chunk paths include the build hash. The authored call site is
            // the stable default diagnostic name, as in an unbundled mount.
            const name = `${source.fileName.split(/[\\/]/).slice(-2).join("/")}:${String(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)}`;
            edits.push({ at: spec.end, text: `, /*liquideck.reaction-reading*/ ${fingerprint === undefined ? "undefined" : JSON.stringify(fingerprint)}, ${JSON.stringify(name)}` });
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      if (edits.length === 0) return undefined;
      let text = source.text;
      for (const edit of edits.sort((a, b) => b.at - a.at)) text = text.slice(0, edit.at) + edit.text + text.slice(edit.at);
      return text;
    },
  };
}
