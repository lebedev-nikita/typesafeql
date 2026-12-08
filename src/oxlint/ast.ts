import type { Context, ESTree, Scope, Variable } from "@oxlint/plugins";

export type Node = ESTree.Node;
export type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

/** The expression under optional chains, non-null assertions, casts and parentheses. */
export function unwrap(node: Node): Node {
  let current = node;
  for (;;) {
    switch (current.type) {
      case "ChainExpression":
      case "TSNonNullExpression":
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSTypeAssertion":
      case "ParenthesizedExpression":
        current = current.expression;
        continue;
      default:
        return current;
    }
  }
}

export function isFunction(node: Node): node is FunctionNode {
  return (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration"
  );
}

/** Whether `inner` lies within `outer` in the source. */
export function inside(inner: Node, outer: Node): boolean {
  return inner.start >= outer.start && inner.end <= outer.end;
}

/** A call of a named method, `object.method(...args)`. */
export type MethodCall = {
  readonly node: ESTree.CallExpression;
  readonly object: Node;
  readonly method: string;
  readonly args: readonly Node[];
};

export function methodCall(node: Node): MethodCall | null {
  const call = unwrap(node);
  if (call.type !== "CallExpression") return null;
  const callee = unwrap(call.callee);
  if (callee.type !== "MemberExpression" || callee.computed) return null;
  if (callee.property.type !== "Identifier") return null;
  return {
    node: call,
    object: unwrap(callee.object),
    method: callee.property.name,
    args: call.arguments,
  };
}

/** One pass over a collection: a callback of an array method, or the body of a `for…of`. */
export type Iteration = {
  /** The callback or the loop statement. */
  readonly node: Node;
  /** The array method, or `for…of`. */
  readonly method: string;
  /** The collection iterated over. */
  readonly source: Node;
  /** The variables bound to the current row. */
  readonly rows: readonly Variable[];
  /** The variables bound to the position of the current row, when the callback declares it. */
  readonly index: readonly Variable[];
  /** The variables bound to the whole collection, the third parameter of a callback. */
  readonly array: readonly Variable[];
};

/** Array methods whose callback runs once per row; the position of the row parameter in it. */
const ROW_PARAMETER = new Map([
  ["map", 0],
  ["flatMap", 0],
  ["filter", 0],
  ["forEach", 0],
  ["reduce", 1],
  ["reduceRight", 1],
]);

/**
 * The innermost pass over a collection that `node` runs in, or `null` when it runs in none, or in
 * a function that is not the callback of such a pass.
 */
export function iterationOf(node: Node, context: Context): Iteration | null {
  let child = node;
  for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (parent.type === "ForOfStatement" && child === parent.body) {
      const rows =
        parent.left.type === "VariableDeclaration"
          ? context.sourceCode.getDeclaredVariables(parent.left)
          : [];
      return {
        node: parent,
        method: "for…of",
        source: unwrap(parent.right),
        rows,
        index: [],
        array: [],
      };
    }
    if (isFunction(parent)) return callbackIteration(parent, context);
  }
  return null;
}

/** The passes `node` runs in, innermost first. */
export function* iterationsOf(node: Node, context: Context): Generator<Iteration> {
  for (let pass = iterationOf(node, context); pass; pass = iterationOf(pass.node, context))
    yield pass;
}

/**
 * The expression a key stands for: itself, or its initializer when it is a variable of the pass,
 * as in `const key = …; index.get(key)`.
 */
export function keyExpression(key: Node, iteration: Iteration, context: Context): Node {
  const expression = unwrap(key);
  const variable = resolve(expression, context);
  if (!variable || !declaredIn(variable, iteration.node)) return expression;
  const declarator = variable.defs[0]?.node;
  return declarator?.type === "VariableDeclarator" && declarator.init
    ? unwrap(declarator.init)
    : expression;
}

/** The collection a callback is called over, and the position of its row parameter. */
type RowSource = { readonly source: Node; readonly method: string; readonly row: number };

/** `source.map(callback)` and the other array methods of `ROW_PARAMETER`. */
function arrayMethodSource(call: MethodCall, callback: Node): RowSource | null {
  const row = ROW_PARAMETER.get(call.method);
  if (row === undefined || call.args[0] !== callback) return null;
  return { source: call.object, method: call.method, row };
}

/** `Array.from(source, callback)`. */
function arrayFromSource(call: MethodCall, callback: Node): RowSource | null {
  const [source, mapper] = call.args;
  if (!source || mapper !== callback) return null;
  if (call.method !== "from" || !isNamed(call.object, "Array")) return null;
  return { source: unwrap(source), method: call.method, row: 0 };
}

function callbackIteration(callback: FunctionNode, context: Context): Iteration | null {
  const call = callback.parent?.type === "CallExpression" ? methodCall(callback.parent) : null;
  const found = call && (arrayMethodSource(call, callback) ?? arrayFromSource(call, callback));
  if (!found) return null;
  const declared = context.sourceCode.getDeclaredVariables(callback);
  const boundBy = (parameter: Node | undefined) =>
    parameter === undefined
      ? []
      : declared.filter((variable) =>
          variable.defs.some((definition) => inside(definition.name, parameter)),
        );
  return {
    node: callback,
    method: found.method,
    source: found.source,
    rows: boundBy(callback.params[found.row]),
    index: boundBy(callback.params[found.row + 1]),
    array: boundBy(callback.params[found.row + 2]),
  };
}

/** Methods of Playwright and Puppeteer that run the function they are given in the browser page. */
const IN_PAGE = new Set([
  "evaluate",
  "evaluateHandle",
  "$eval",
  "$$eval",
  "waitForFunction",
  "addInitScript",
  "evaluateOnNewDocument",
]);

/**
 * Whether `node` lies in a function a test driver runs in the browser page, `page.evaluate(() =>
 * …)`: code there cannot import a library.
 */
export function inBrowserPage(node: Node): boolean {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (!isFunction(child) || parent.type !== "CallExpression") continue;
    const call = methodCall(parent);
    if (call && IN_PAGE.has(call.method) && call.args.includes(child)) return true;
  }
  return false;
}

export function isNamed(node: Node, name: string): boolean {
  return node.type === "Identifier" && node.name === name;
}

/** Whether the code of `node` reads or writes one of the variables. */
export function mentions(node: Node, variables: readonly Variable[]): boolean {
  return variables.some((variable) =>
    variable.references.some((reference) => inside(reference.identifier, node)),
  );
}

/** The names no declaration in the file binds, per file, as variables of their own. */
const undeclared = new WeakMap<Scope, Map<string, Variable>>();

/**
 * The variable an identifier refers to, or `null` when the node is not an identifier. A name the
 * file does not declare, a global, gets a variable too, holding every use of the name in the
 * file, so that code over globals is analysed like code over locals.
 */
export function resolve(identifier: Node, context: Context): Variable | null {
  if (identifier.type !== "Identifier") return null;
  let scope: Scope | null = context.sourceCode.getScope(identifier);
  for (; scope; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable) return variable;
  }
  const global = context.sourceCode.scopeManager.globalScope;
  if (!global) return null;
  const names = undeclared.get(global) ?? new Map<string, Variable>();
  undeclared.set(global, names);
  let variable = names.get(identifier.name);
  if (!variable) {
    variable = {
      name: identifier.name,
      scope: global,
      identifiers: [],
      defs: [],
      references: global.through.filter(
        (reference) => reference.identifier.name === identifier.name,
      ),
    };
    names.set(identifier.name, variable);
  }
  return variable;
}

/** The variable an expression starts from: `orders` in `orders.items[0].lines`. */
export function rootVariable(expression: Node, context: Context): Variable | null {
  let current = unwrap(expression);
  for (;;) {
    if (current.type === "MemberExpression") current = unwrap(current.object);
    else if (current.type === "CallExpression") current = unwrap(current.callee);
    else return resolve(current, context);
  }
}

/** Whether the variable is declared within `node`. */
export function declaredIn(variable: Variable, node: Node): boolean {
  return variable.defs.some((definition) => inside(definition.name, node));
}

/** The source text of a node on one line, shortened for a message. */
export function show(node: Node, context: Context): string {
  const text = context.sourceCode.getText(node).replace(/\s+/g, " ");
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

/** Methods that change the collection they are called on. */
const MUTATORS = new Set([
  "push",
  "unshift",
  "splice",
  "pop",
  "shift",
  "set",
  "add",
  "delete",
  "clear",
  "sort",
  "reverse",
  "fill",
]);

/** The expression `node` is the value of, above its optional chains, non-null assertions and casts. */
function wrapped(node: Node): Node {
  let outer = node;
  while (outer.parent && unwrap(outer.parent) !== outer.parent) outer = outer.parent;
  return outer;
}

/**
 * Whether the value of `node` is changed in place: a mutating method is called on it, or one of
 * its members is assigned or updated.
 */
export function isMutated(node: Node): boolean {
  const value = wrapped(node);
  const member = value.parent;
  if (member?.type !== "MemberExpression" || member.object !== value) return false;
  const target = wrapped(member);
  const user = target.parent;
  if (user?.type === "AssignmentExpression") return user.left === target;
  if (user?.type === "UpdateExpression") return true;
  return (
    !member.computed &&
    member.property.type === "Identifier" &&
    MUTATORS.has(member.property.name) &&
    user?.type === "CallExpression" &&
    user.callee === target
  );
}

/** Whether a reference to a keyed collection is the object of a read of an entry, `x.get(…)`. */
export function entryRead(identifier: Node): ESTree.CallExpression | null {
  const member = identifier.parent;
  if (member?.type !== "MemberExpression" || member.object !== identifier || member.computed)
    return null;
  if (member.property.type !== "Identifier" || member.property.name !== "get") return null;
  const call = wrapped(member).parent;
  return call?.type === "CallExpression" ? call : null;
}

/**
 * Whether a reference to a keyed collection writes into it: `x.set(…)`, `x[k] = …`, or an entry
 * fetched to be changed, `x.get(k).push(…)`.
 */
export function isFill(identifier: Node): boolean {
  if (isMutated(identifier)) return true;
  const read = entryRead(identifier);
  return read !== null && isMutated(read);
}

/** Whether a variable is written into, as `isFill` has it, somewhere within `node`. */
export function filledIn(variable: Variable, node: Node): boolean {
  return variable.references.some(
    ({ identifier }) => inside(identifier, node) && isFill(identifier),
  );
}

/**
 * Tells the first report of a kind in a pass from the later ones, so that a pass is reported once
 * per kind however many times it shows the pattern.
 */
export function firstIn(): (pass: Node, kind: string) => boolean {
  const reported = new Map<Node, Set<string>>();
  return (pass, kind) => {
    const kinds = reported.get(pass) ?? new Set<string>();
    reported.set(pass, kinds);
    if (kinds.has(kind)) return false;
    kinds.add(kind);
    return true;
  };
}

const CONTAINERS = new Set(["Map", "Set", "WeakMap", "WeakSet", "Array"]);

/** Whether an expression makes a container: an array literal, `new Map()`, `new Set()`. */
function isContainer(expression: Node): boolean {
  if (expression.type === "ArrayExpression") return true;
  if (expression.type !== "NewExpression") return false;
  return expression.callee.type === "Identifier" && CONTAINERS.has(expression.callee.name);
}

/** Every expression assigned to a variable: its initializer and later writes. */
function valuesOf(variable: Variable): Node[] {
  return variable.references.flatMap(({ writeExpr }) => (writeExpr ? [writeExpr] : []));
}

/**
 * Whether the value an entry starts from or is replaced by is a container: rows collected, or an
 * index nested in an index, rather than a total.
 */
export function collectsRows(value: Node, context: Context, seen = new Set<Variable>()): boolean {
  const expression = unwrap(value);
  if (isContainer(expression)) return true;
  if (expression.type === "LogicalExpression") return collectsRows(expression.right, context, seen);
  const variable = resolve(expression, context);
  if (variable === null || seen.has(variable)) return false;
  seen.add(variable);
  return valuesOf(variable).some((written) => collectsRows(written, context, seen));
}

/** A module constant by naming convention, `THEMES`, for a binding whose initializer is elsewhere. */
const CONSTANT_NAME = /^[A-Z][A-Z\d]*(?:_[A-Z\d]+)*$/;

/** Calls that list the keys, values or entries of an object: the pass is over the object itself. */
const OBJECT_LISTS = new Set(["keys", "values", "entries"]);

/** Whether an expression is an array literal of its own elements, nothing spread into it. */
const isListLiteral = (node: Node): boolean =>
  node.type === "ArrayExpression" &&
  node.elements.every((element) => element?.type !== "SpreadElement");

/** The initializer of a variable declared `const`, or `null`. */
function constInit(variable: Variable): Node | null {
  const declarator = variable.defs[0]?.node;
  if (declarator?.type !== "VariableDeclarator" || !declarator.init) return null;
  const declaration = declarator.parent;
  return declaration?.type === "VariableDeclaration" && declaration.kind === "const"
    ? unwrap(declarator.init)
    : null;
}

/**
 * Whether a variable holds a constant written out in the code: a `const` initialized with an array
 * or object literal, or an imported constant named in upper case.
 */
function isConstant(variable: Variable): boolean {
  if (variable.defs[0]?.type === "ImportBinding") return CONSTANT_NAME.test(variable.name);
  const init = constInit(variable);
  return init !== null && (init.type === "ObjectExpression" || isListLiteral(init));
}

/**
 * Whether a pass goes over a small fixed list: an array literal, or a constant written out in the
 * code, or its `Object.keys`, `values` or `entries`. Matching rows against each item of such a
 * list splits them over a known domain, which a join does not state better.
 */
export function isFixedList(source: Node, context: Context): boolean {
  let list = unwrap(source);
  const call = methodCall(list);
  if (call && isNamed(call.object, "Object") && OBJECT_LISTS.has(call.method) && call.args[0])
    list = unwrap(call.args[0]);
  if (list.type === "ArrayExpression") return isListLiteral(list);
  const variable = resolve(list, context);
  return variable !== null && isConstant(variable);
}

/**
 * Whether a key is glued from two or more values into a string: `${a}:${b}`, or
 * `[a, b].join(separator)`. An array key would keep the values and their types.
 */
export function isGluedKey(key: Node): boolean {
  if (key.type === "TemplateLiteral") return key.expressions.length >= 2;
  const call = methodCall(key);
  if (call?.method !== "join" || call.object.type !== "ArrayExpression") return false;
  return call.object.elements.length >= 2;
}
