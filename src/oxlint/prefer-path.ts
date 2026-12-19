import type { Context, ESTree, Rule, Variable } from "@oxlint/plugins";

import { inBrowserPage, methodCall, resolve, type FunctionNode, type Node } from "./ast.ts";

/** Standalone functions from `typesafeql` whose first argument accepts a column or dotted path. */
const FIRST_ARG_PATH = new Set([
  "sum",
  "avg",
  "min",
  "max",
  "lastValue",
  "array",
  "concat",
  "byKey",
  "asc",
  "desc",
  "lag",
  "lead",
]);

/** Query methods that return another Query or Grouped object. */
const QUERY_CHAIN_METHODS = new Set([
  "where",
  "notNull",
  "select",
  "join",
  "leftJoin",
  "joinMany",
  "joinOne",
  "joinOneUnsafe",
  "semiJoin",
  "antiJoin",
  "crossJoin",
  "zip",
  "zipUnsafe",
  "groupBy",
  "agg",
  "window",
  "orderBy",
  "distinct",
  "whereMax",
  "whereMin",
  "limit",
  "offset",
  "pipe",
]);

/** Join methods that take `(sources, leftKey, rightKey, options?)`. */
const ALIASED_JOINS = new Set(["join", "leftJoin", "joinMany", "joinOne", "joinOneUnsafe"]);

/** Join methods that take `{ select }` in their options object. */
const SELECT_JOINS = new Set(["joinMany", "joinOne", "joinOneUnsafe"]);

/** Join methods that take `(source, leftKey, rightKey)` without an alias. */
const UNALIASED_JOINS = new Set(["semiJoin", "antiJoin"]);

/** Common built-in properties of arrays/strings/Sets/Maps that are not plain-object fields. */
const BUILTIN_NESTED_PROPS = new Set(["length", "size"]);

const IDENTIFIER_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const MAX_SEGMENTS = 5;

type RowBindings =
  | { readonly kind: "id"; readonly name: string }
  | { readonly kind: "destructure"; readonly map: ReadonlyMap<string, string> };

type Chain = { readonly segments: readonly string[]; readonly optional: boolean };

function stripParens(node: Node): Node {
  let current = node;
  while (current.type === "ParenthesizedExpression") current = current.expression;
  return current;
}

function isSelectorFunction(node: Node): node is FunctionNode {
  const isFn = node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";
  return isFn && !node.async && !node.generator;
}

function destructureEntry(
  prop: ESTree.ObjectPattern["properties"][number],
): [string, string] | null {
  if (prop.type !== "Property" || prop.computed) return null;
  if (prop.key.type !== "Identifier" || prop.value.type !== "Identifier") return null;
  return [prop.value.name, prop.key.name];
}

function destructuredBindings(pattern: ESTree.ObjectPattern): RowBindings | null {
  if (pattern.properties.length === 0) return null;
  const map = new Map<string, string>();
  for (const prop of pattern.properties) {
    const entry = destructureEntry(prop);
    if (!entry) return null;
    map.set(entry[0], entry[1]);
  }
  return { kind: "destructure", map };
}

/** Extracts the single unannotated row parameter of a selector function. */
function rowBindings(fn: FunctionNode): RowBindings | null {
  if (fn.params.length !== 1) return null;
  const param = fn.params[0]!;
  if ("typeAnnotation" in param && param.typeAnnotation) return null;
  if (param.type === "Identifier") return { kind: "id", name: param.name };
  return param.type === "ObjectPattern" ? destructuredBindings(param) : null;
}

/** Returns the single returned expression of a selector function, or `null`. */
function selectorBody(fn: FunctionNode): Node | null {
  if (!fn.body) return null;
  if (fn.body.type !== "BlockStatement") return fn.body;
  const [stmt, ...rest] = fn.body.body;
  return rest.length === 0 && stmt?.type === "ReturnStatement" ? stmt.argument : null;
}

function selectorParts(node: Node): { readonly bindings: RowBindings; readonly body: Node } | null {
  const fn = stripParens(node);
  if (!isSelectorFunction(fn)) return null;
  const bindings = rowBindings(fn);
  const body = bindings ? selectorBody(fn) : null;
  return bindings && body ? { bindings, body } : null;
}

function unwrapChain(node: Node, allowOptional: boolean): Node | null {
  const current = stripParens(node);
  if (current.type !== "ChainExpression") return current;
  return allowOptional ? stripParens(current.expression) : null;
}

function walkMembers(
  start: Node,
  allowOptional: boolean,
): { readonly base: Node; readonly segments: string[]; readonly optional: boolean } | null {
  let current = unwrapChain(start, allowOptional);
  if (!current) return null;
  const reversed: string[] = [];
  let optional = false;
  while (current.type === "MemberExpression") {
    if (current.computed || current.property.type !== "Identifier") return null;
    if (current.optional && !allowOptional) return null;
    optional ||= current.optional;
    reversed.push(current.property.name);
    current = stripParens(current.object);
  }
  return { base: current, segments: reversed.reverse(), optional };
}

function validSegments(segments: readonly string[]): boolean {
  if (segments.length === 0 || segments.length > MAX_SEGMENTS) return false;
  return segments.length < 2 || !BUILTIN_NESTED_PROPS.has(segments[segments.length - 1]!);
}

/** Walks a non-computed member chain rooted at the row parameter. */
function readChain(node: Node, bindings: RowBindings, allowOptional: boolean): Chain | null {
  const walked = walkMembers(node, allowOptional);
  if (!walked || walked.base.type !== "Identifier") return null;
  const { segments, optional } = walked;
  if (bindings.kind === "id") {
    if (walked.base.name !== bindings.name) return null;
  } else {
    const root = bindings.map.get(walked.base.name);
    if (root === undefined) return null;
    segments.unshift(root);
  }
  return validSegments(segments) ? { segments, optional } : null;
}

function nullishLeft(node: Node): Node | null {
  if (node.type !== "LogicalExpression" || node.operator !== "??") return null;
  const right = stripParens(node.right);
  return right.type === "Literal" && right.value === null ? node.left : null;
}

/** Extracts a column or dotted path from an expression, including `row.a?.b ?? null`. */
function extractPath(expr: Node, bindings: RowBindings): string | null {
  const node = stripParens(expr);
  const left = nullishLeft(node);
  if (left) {
    const chain = readChain(left, bindings, true);
    return chain && chain.optional && chain.segments.length >= 2 ? chain.segments.join(".") : null;
  }
  const chain = readChain(node, bindings, false);
  return chain && !chain.optional ? chain.segments.join(".") : null;
}

/** Extracts a path from a selector function `(row) => row.a.b`. */
function pathFromSelector(node: Node): string | null {
  const parts = selectorParts(node);
  return parts ? extractPath(parts.body, parts.bindings) : null;
}

/** Extracts a tuple of paths from `(row) => [row.a, row.b.c]`. */
function pathsFromSelector(node: Node): readonly string[] | null {
  const parts = selectorParts(node);
  if (!parts) return null;
  const arr = stripParens(parts.body);
  if (arr.type !== "ArrayExpression" || arr.elements.length === 0) return null;
  const paths: string[] = [];
  for (const el of arr.elements) {
    const p = el && el.type !== "SpreadElement" ? extractPath(el, parts.bindings) : null;
    if (p === null) return null;
    paths.push(p);
  }
  return paths;
}

function objectKeyName(key: Node): string | null {
  if (key.type === "Identifier") return key.name;
  return key.type === "Literal" && typeof key.value === "string" ? key.value : null;
}

function plainInitProperty(prop: ESTree.ObjectExpression["properties"][number]) {
  return prop.type === "Property" && !prop.computed && !prop.method && prop.kind === "init"
    ? prop
    : null;
}

function stringLiteralValue(node: Node): string | null {
  return node.type === "Literal" && typeof node.value === "string" ? node.value : null;
}

function objectPathEntry(
  prop: ESTree.ObjectExpression["properties"][number],
  bindings: RowBindings,
): [string, string] | null {
  const plain = plainInitProperty(prop);
  const key = plain ? objectKeyName(plain.key) : null;
  const p = plain && key !== null ? extractPath(plain.value, bindings) : null;
  return key !== null && p !== null ? [key, p] : null;
}

/** Extracts a mapping `{ outKey: "a.b" }` from `(row) => ({ outKey: row.a.b })`. */
function pathMapFromSelector(node: Node): readonly (readonly [string, string])[] | null {
  const parts = selectorParts(node);
  if (!parts) return null;
  const obj = stripParens(parts.body);
  if (obj.type !== "ObjectExpression" || obj.properties.length === 0) return null;
  const entries: [string, string][] = [];
  for (const prop of obj.properties) {
    const entry = objectPathEntry(prop, parts.bindings);
    if (!entry) return null;
    entries.push(entry);
  }
  return entries;
}

/** Returns the path when `node` is a single-entry object `{ p: "p" }` joining on the same path. */
function samePathJoinObject(node: Node): string | null {
  const obj = stripParens(node);
  if (obj.type !== "ObjectExpression" || obj.properties.length !== 1) return null;
  const plain = plainInitProperty(obj.properties[0]!);
  if (!plain) return null;
  const key = objectKeyName(plain.key);
  return key !== null && key === stringLiteralValue(plain.value) ? key : null;
}

function formatKey(key: string): string {
  return IDENTIFIER_KEY.test(key) ? key : JSON.stringify(key);
}

function formatObject(entries: readonly (readonly [string, string])[]): string {
  return `{ ${entries.map(([k, v]) => `${formatKey(k)}: ${JSON.stringify(v)}`).join(", ")} }`;
}

function formatPair(left: string, right: string): string {
  return left === right ? JSON.stringify(left) : formatObject([[left, right]]);
}

function formatJoinKeys(leftArg: Node, rightArg: Node): string | null {
  const singleLeft = pathFromSelector(leftArg);
  const singleRight = pathFromSelector(rightArg);
  if (singleLeft !== null && singleRight !== null) return formatPair(singleLeft, singleRight);
  const lefts = pathsFromSelector(leftArg);
  const rights = pathsFromSelector(rightArg);
  if (!lefts || !rights || lefts.length !== rights.length) return null;
  if (new Set(lefts).size !== lefts.length) return null;
  if (lefts.length === 1) return formatPair(lefts[0]!, rights[0]!);
  return formatObject(lefts.map((l, i) => [l, rights[i]!] as const));
}

/** Finds a named property on an object literal, e.g. `per` or `partitionBy` or `select`. */
function objectProperty(node: Node | undefined, name: string): Node | undefined {
  if (!node) return undefined;
  const obj = stripParens(node);
  if (obj.type !== "ObjectExpression") return undefined;
  for (const prop of obj.properties) {
    if (prop.type === "Property" && !prop.computed && prop.key.type === "Identifier") {
      if (prop.key.name === name) return prop.value;
    }
  }
  return undefined;
}

type Imports = {
  readonly named: Map<Variable, string>;
  readonly namespaces: Set<Variable>;
  hasTypesafeql: boolean;
};

function recordImport(stmt: ESTree.ImportDeclaration, imports: Imports, context: Context): void {
  if (stmt.source.value !== "typesafeql") return;
  imports.hasTypesafeql = true;
  for (const spec of stmt.specifiers) {
    const [variable] = context.sourceCode.getDeclaredVariables(spec);
    if (!variable) continue;
    if (spec.type === "ImportNamespaceSpecifier") imports.namespaces.add(variable);
    else if (spec.type === "ImportSpecifier") {
      const name = spec.imported.type === "Identifier" ? spec.imported.name : spec.imported.value;
      imports.named.set(variable, name);
    }
  }
}

function namespaceProp(
  node: ESTree.MemberExpression,
  imports: Imports,
  context: Context,
): string | null {
  if (node.computed || node.object.type !== "Identifier" || node.property.type !== "Identifier")
    return null;
  const variable = resolve(node.object, context);
  return variable && imports.namespaces.has(variable) ? node.property.name : null;
}

function importedName(node: Node, imports: Imports, context: Context): string | null {
  const target = stripParens(node);
  if (target.type === "Identifier") {
    const variable = resolve(target, context);
    return variable ? (imports.named.get(variable) ?? null) : null;
  }
  return target.type === "MemberExpression" ? namespaceProp(target, imports, context) : null;
}

function isQueryType(
  annotation: ESTree.TSTypeAnnotation | null | undefined,
  imports: Imports,
  context: Context,
): boolean {
  const typeNode = annotation?.typeAnnotation;
  if (!typeNode || typeNode.type !== "TSTypeReference") return false;
  const name = typeNode.typeName;
  if (name.type === "Identifier") return importedName(name, imports, context) === "Query";
  if (name.type !== "TSQualifiedName" || name.left.type !== "Identifier") return false;
  const variable = resolve(name.left, context);
  return Boolean(variable && imports.namespaces.has(variable) && name.right.name === "Query");
}

function defTypeAnnotation(def: Node): ESTree.TSTypeAnnotation | null | undefined {
  if (def.type === "VariableDeclarator" && "typeAnnotation" in def.id) return def.id.typeAnnotation;
  return "typeAnnotation" in def ? (def.typeAnnotation as ESTree.TSTypeAnnotation) : undefined;
}

function isQueryCall(
  callNode: ESTree.CallExpression,
  imports: Imports,
  context: Context,
  seen: Set<Variable>,
): boolean {
  const root = importedName(callNode.callee, imports, context);
  if (root === "from" || root === "fullJoin") return true;
  const call = methodCall(callNode);
  return Boolean(
    call && QUERY_CHAIN_METHODS.has(call.method) && isQuery(call.object, imports, context, seen),
  );
}

function isQueryIdentifier(
  id: Node,
  imports: Imports,
  context: Context,
  seen: Set<Variable>,
): boolean {
  const variable = resolve(id, context);
  if (!variable || seen.has(variable)) return false;
  seen.add(variable);
  const def = variable.defs[0]?.node;
  if (!def) return false;
  if (def.type === "VariableDeclarator" && def.init && isQuery(def.init, imports, context, seen)) {
    return true;
  }
  return isQueryType(defTypeAnnotation(def), imports, context);
}

function isQuery(
  node: Node,
  imports: Imports,
  context: Context,
  seen = new Set<Variable>(),
): boolean {
  const target = stripParens(node);
  if (target.type === "CallExpression") return isQueryCall(target, imports, context, seen);
  if (target.type === "Identifier") return isQueryIdentifier(target, imports, context, seen);
  return false;
}

/**
 * Reports trivial field-reading selector functions in typesafeql calls where a column name, dotted
 * path, or path map can be written directly.
 */
export const preferPath: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Prefer column names, dotted paths or path maps over trivial field-reading selectors in typesafeql",
    },
    schema: [],
    messages: {
      path: "This selector only reads a column or path. Pass `{{replacement}}` directly instead.",
      joinKey: "These key selectors only read columns or paths. Pass `{{replacement}}` instead.",
      sameJoinKey: "Both sides join on the same path. Pass `{{replacement}}` directly instead.",
    },
  },
  create(context) {
    const imports: Imports = { named: new Map(), namespaces: new Set(), hasTypesafeql: false };

    const reportPath = (node: Node, replacement: string): void => {
      context.report({ node, messageId: "path", data: { replacement } });
    };

    const checkSinglePath = (arg: Node | undefined): void => {
      const p = arg ? pathFromSelector(arg) : null;
      if (arg && p !== null) reportPath(arg, JSON.stringify(p));
    };

    const checkPathOrTuple = (arg: Node | undefined, asArray: boolean): void => {
      if (!arg) return;
      const single = pathFromSelector(arg);
      if (single !== null) return reportPath(arg, JSON.stringify(single));
      const list = pathsFromSelector(arg);
      if (!list) return;
      const items = list.map((p) => JSON.stringify(p)).join(", ");
      reportPath(arg, asArray ? `[${items}]` : items);
    };

    const checkSelectArg = (arg: Node | undefined): void => {
      if (!arg) return;
      const single = pathFromSelector(arg);
      if (single !== null) return reportPath(arg, JSON.stringify(single));
      const map = pathMapFromSelector(arg);
      if (map) reportPath(arg, formatObject(map));
    };

    const checkGroupByArg = (arg: Node | undefined): void => {
      const map = arg ? pathMapFromSelector(arg) : null;
      if (!arg || !map) return;
      const allPlain = map.every(([k, p]) => k === p && !p.includes("."));
      const replacement = allPlain
        ? map.map(([k]) => JSON.stringify(k)).join(", ")
        : formatObject(map);
      reportPath(arg, replacement);
    };

    const checkSameJoinObject = (arg: Node | undefined): void => {
      const same = arg ? samePathJoinObject(arg) : null;
      if (arg && same !== null) {
        context.report({
          node: arg,
          messageId: "sameJoinKey",
          data: { replacement: JSON.stringify(same) },
        });
      }
    };

    const checkJoin = (
      args: readonly Node[],
      firstKeyIndex: number,
      allowSelect: boolean,
    ): void => {
      const leftArg = args[firstKeyIndex];
      const rightArg = args[firstKeyIndex + 1];
      const bothFunctions =
        leftArg &&
        rightArg &&
        isSelectorFunction(stripParens(leftArg)) &&
        isSelectorFunction(stripParens(rightArg));
      if (bothFunctions) {
        const replacement = formatJoinKeys(leftArg, rightArg);
        if (replacement !== null) {
          context.report({ node: leftArg, messageId: "joinKey", data: { replacement } });
        }
        if (allowSelect) checkSinglePath(objectProperty(args[firstKeyIndex + 2], "select"));
        return;
      }
      checkSameJoinObject(leftArg);
      if (allowSelect) checkSinglePath(objectProperty(args[firstKeyIndex + 1], "select"));
    };

    const checkExtremes = (args: readonly Node[]): void => {
      checkSinglePath(args[0]);
      checkPathOrTuple(objectProperty(args[1], "per"), true);
    };

    const checkPairArgs = (args: readonly Node[]): void => {
      checkSinglePath(args[0]);
      checkSinglePath(args[1]);
    };

    const methodHandlers = new Map<string, (args: readonly Node[]) => void>([
      ["select", (args) => checkSelectArg(args[0])],
      ["groupBy", (args) => checkGroupByArg(args[0])],
      ["distinct", (args) => checkPathOrTuple(args[0], false)],
      ["whereMax", checkExtremes],
      ["whereMin", checkExtremes],
      [
        "window",
        (args) =>
          args.length >= 2 && checkPathOrTuple(objectProperty(args[0], "partitionBy"), true),
      ],
      ["toMap", checkPairArgs],
      ["toIndex", checkPairArgs],
      ["toRecord", checkPairArgs],
    ]);

    const checkImportedCall = (fnName: string, args: readonly Node[]): void => {
      if (FIRST_ARG_PATH.has(fnName)) checkSinglePath(args[0]);
      else if (fnName === "recordUnsafe") checkSinglePath(args[1]);
      else if (fnName === "fullJoin") checkJoin(args, 2, false);
    };

    const checkQueryMethod = (method: string, args: readonly Node[]): void => {
      const handler = methodHandlers.get(method);
      if (handler) handler(args);
      else if (ALIASED_JOINS.has(method)) checkJoin(args, 1, SELECT_JOINS.has(method));
      else if (UNALIASED_JOINS.has(method)) checkJoin(args, 1, false);
    };

    return {
      Program(program) {
        for (const stmt of program.body) {
          if (stmt.type === "ImportDeclaration") recordImport(stmt, imports, context);
        }
      },
      CallExpression(node) {
        if (!imports.hasTypesafeql || inBrowserPage(node)) return;
        const fnName = importedName(node.callee, imports, context);
        if (fnName !== null) return checkImportedCall(fnName, node.arguments);
        const call = methodCall(node);
        if (call && isQuery(call.object, imports, context))
          checkQueryMethod(call.method, call.args);
      },
    };
  },
};
