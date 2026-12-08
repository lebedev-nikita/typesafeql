import type { Context, ESTree, Rule, Variable } from "@oxlint/plugins";

import {
  collectsRows,
  declaredIn,
  entryRead,
  filledIn,
  firstIn,
  inBrowserPage,
  inside,
  isFill,
  isFunction,
  isMutated,
  isNamed,
  iterationOf,
  keyExpression,
  mentions,
  methodCall,
  resolve,
  rootVariable,
  show,
  unwrap,
  type Iteration,
  type MethodCall,
  type Node,
} from "./ast.ts";

/**
 * Array methods that search a collection, and the join each stands for when its result becomes
 * part of the row. `some` only tells whether a match exists, so it counts in a `filter` alone.
 */
const SCANS = new Map<string, string | null>([
  ["find", "leftJoin"],
  ["findLast", "leftJoin"],
  ["filter", "joinMany"],
  ["some", null],
]);

const COMPARISONS = new Set(["===", "!==", "==", "!=", "<", "<=", ">", ">="]);

/** Whether the value of the expression is negated: `!expression`, through chains and casts. */
function isNegated(node: Node): boolean {
  let parent = node.parent;
  while (parent && unwrap(parent) !== parent) parent = parent.parent;
  return parent?.type === "UnaryExpression" && parent.operator === "!";
}

/** How a variable came to be an index of a collection: one row per key or many, in a Map or an object. */
type Origin = { readonly rows: "one" | "many"; readonly keyed: "map" | "object" };

/** Calls that build an index from a collection. */
const FACTORIES = new Map<string, Origin>([
  ["Object.fromEntries", { rows: "one", keyed: "object" }],
  ["Map.groupBy", { rows: "many", keyed: "map" }],
  ["Object.groupBy", { rows: "many", keyed: "object" }],
]);

/**
 * An index made by a constructor or a literal: `new Map(entries)`, or an empty one filled later.
 * `filled` tells how other passes fill it: one row per key, many, or not at all.
 */
function constructed(init: Node, filled: () => Origin["rows"] | null): Origin | null {
  if (init.type === "NewExpression" && isNamed(init.callee, "Map")) {
    const rows = filled() ?? (init.arguments.length > 0 ? "one" : null);
    return rows && { rows, keyed: "map" };
  }
  if (init.type !== "ObjectExpression" || init.properties.length > 0) return null;
  const rows = filled();
  return rows && { rows, keyed: "object" };
}

/** An index made by a call: `Object.fromEntries(…)`, `Map.groupBy(…)`, `Object.groupBy(…)`. */
function produced(init: Node): Origin | null {
  const call = methodCall(init);
  if (call?.object.type !== "Identifier") return null;
  return FACTORIES.get(`${call.object.name}.${call.method}`) ?? null;
}

/** Whether a reference reads an entry without changing it: `index.get(key)`, `index[key]`. */
function readsEntry(identifier: Node): boolean {
  if (isFill(identifier)) return false;
  if (entryRead(identifier)) return true;
  const member = identifier.parent;
  return member?.type === "MemberExpression" && member.computed && member.object === identifier;
}

/** The value `index.set(key, value)` writes, when the reference is the object of such a call. */
function setValue(identifier: Node): Node | null {
  const call = identifier.parent?.parent;
  const set = call ? methodCall(call) : null;
  return set?.method === "set" && set.object === identifier ? (set.args[1] ?? null) : null;
}

/**
 * How a reference fills the variable as an index, when it does: inside a pass over a collection,
 * with one row per key, or many when it collects rows per key, changing an entry in place,
 * `index.get(key).push(row)`, or writing back a container. A fill outside any pass is a cache
 * filled on demand; a pass that reads entries and writes back a value computed from them keeps
 * totals, an accumulator.
 */
function indexFill(variable: Variable, identifier: Node, context: Context): Origin["rows"] | null {
  if (!isFill(identifier)) return null;
  const pass = iterationOf(identifier, context);
  if (!pass) return null;
  if (!isMutated(identifier)) return "many";
  const value = setValue(identifier);
  if (value && collectsRows(value, context)) return "many";
  const reads = variable.references.some(
    (reference) => inside(reference.identifier, pass.node) && readsEntry(reference.identifier),
  );
  return reads ? null : "one";
}

/**
 * Whether the variable is an index built from a collection: a `Map` or object constructed from
 * entries, a `groupBy`, or an empty one filled in another pass over a collection.
 */
function originOf(variable: Variable, reader: Iteration, context: Context): Origin | null {
  const declarator = variable.defs[0]?.node;
  if (declarator?.type !== "VariableDeclarator" || !declarator.init) return null;
  const init = unwrap(declarator.init);
  const filled = () => {
    const fills = variable.references.flatMap(({ identifier }) => {
      const rows = inside(identifier, reader.node)
        ? null
        : indexFill(variable, identifier, context);
      return rows ? [rows] : [];
    });
    return fills.includes("many") ? "many" : fills.length > 0 ? "one" : null;
  };
  return constructed(init, filled) ?? produced(init);
}

/** The expression `node` is the value of, above parentheses and optional chains. */
function valueOf(node: Node): Node {
  let outer = node;
  while (
    outer.parent?.type === "ParenthesizedExpression" ||
    outer.parent?.type === "ChainExpression"
  )
    outer = outer.parent;
  return outer;
}

/** Whether a statement throws, alone or as the first statement of a block. */
function throws(statement: Node): boolean {
  if (statement.type === "BlockStatement") return statement.body[0]?.type === "ThrowStatement";
  return statement.type === "ThrowStatement";
}

/** The statement after `statement` in its block, if any. */
function nextStatement(statement: Node): Node | undefined {
  const block = statement.parent;
  if (block?.type !== "BlockStatement" && block?.type !== "Program") return undefined;
  const body: readonly Node[] = block.body;
  return body[body.indexOf(statement) + 1];
}

/** Whether `value` initializes a variable that the next statement tests to throw. */
function throwsWithout(value: Node, context: Context): boolean {
  const declarator = value.parent;
  if (declarator?.type !== "VariableDeclarator" || declarator.init !== value) return false;
  const next = declarator.parent && nextStatement(declarator.parent);
  if (next?.type !== "IfStatement" || !throws(next.consequent)) return false;
  const tested = ({ identifier }: { identifier: Node }) => inside(identifier, next.test);
  return context.sourceCode
    .getDeclaredVariables(declarator)
    .some((variable) => variable.references.some(tested));
}

/**
 * Whether the code asserts that a search or a lookup finds its row: `find(…)!`, or a variable it
 * initializes that the next statement tests to throw, `if (!match) throw …`.
 */
function isAsserted(node: Node, context: Context): boolean {
  const value = valueOf(node);
  return value.parent?.type === "TSNonNullExpression" || throwsWithout(value, context);
}

/** Whether a key is glued from two or more values: `${a}:${b}`. */
const isComposite = (key: Node): boolean =>
  key.type === "TemplateLiteral" && key.expressions.length >= 2;

/**
 * Whether a collection is not another collection to join: it belongs to the row of the pass, is
 * made inside it, or is grown by the pass itself, as the list of items seen so far.
 */
function isOwnCollection(collection: Node, iteration: Iteration, context: Context): boolean {
  // A collection picked by the row, `groups[row.key]`, belongs to the row as much as `row.items`.
  if (mentions(collection, iteration.rows)) return true;
  const root = rootVariable(collection, context);
  if (root === null) return false;
  if (iteration.rows.includes(root)) return true;
  return declaredIn(root, iteration.node) || filledIn(root, iteration.node);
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
function isFixedList(source: Node, context: Context): boolean {
  let list = unwrap(source);
  const call = methodCall(list);
  if (call && isNamed(call.object, "Object") && OBJECT_LISTS.has(call.method) && call.args[0])
    list = unwrap(call.args[0]);
  if (list.type === "ArrayExpression") return isListLiteral(list);
  const variable = resolve(list, context);
  return variable !== null && isConstant(variable);
}

/** Statements and expressions that branch on their `test`. */
const BRANCHES = new Set([
  "IfStatement",
  "ConditionalExpression",
  "WhileStatement",
  "DoWhileStatement",
  "ForStatement",
]);

/** Whether `node` lies in the condition of a branch within `pass`. */
function inCondition(node: Node, pass: Node): boolean {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (child === pass) return false;
    if (BRANCHES.has(parent.type) && "test" in parent && parent.test === child) return true;
  }
  return false;
}

/**
 * Whether the pass carries a state from row to row and branches on it: it assigns a `let` declared
 * outside it and tests that variable in a condition, as a scanner tracks being inside a block. A
 * search there serves an algorithm, not a join; a total that is only added to is not such a state.
 */
function carriesState(iteration: Iteration): boolean {
  const scope = iteration.rows[0]?.scope;
  if (!scope) return false;
  const outer = new Set(
    scope.through.flatMap(({ resolved }) =>
      resolved && !declaredIn(resolved, iteration.node) ? [resolved] : [],
    ),
  );
  return [...outer].some((variable) => {
    const declarator = variable.defs[0]?.node;
    if (declarator?.type !== "VariableDeclarator") return false;
    if (declarator.parent?.type !== "VariableDeclaration" || declarator.parent.kind === "const")
      return false;
    const within = variable.references.filter(({ identifier }) =>
      inside(identifier, iteration.node),
    );
    return (
      within.some((reference) => reference.isWrite()) &&
      within.some(
        (reference) => reference.isRead() && inCondition(reference.identifier, iteration.node),
      )
    );
  });
}

/** Whether a use of a row is an operand of `!==`, which only excludes a value. */
function excludes(identifier: Node): boolean {
  const user = identifier.parent;
  if (user?.type !== "BinaryExpression") return false;
  return user.operator === "!==" || user.operator === "!=";
}

/** Methods that test whether a collection holds a value. */
const MEMBERSHIP = new Set(["has", "includes"]);

/**
 * Whether a use of a row is the collection of a membership test, `row.tags.has(value)`: the search
 * then keeps the values the row holds, a set operation on the row's own collection.
 */
function holds(identifier: Node): boolean {
  let target = identifier;
  for (let member = target.parent; member?.type === "MemberExpression"; member = target.parent) {
    if (member.object !== target) return false;
    const name = !member.computed && member.property.type === "Identifier" && member.property.name;
    if (name && MEMBERSHIP.has(name)) return member.parent?.type === "CallExpression";
    target = member;
  }
  return false;
}

/**
 * Whether a predicate matches on the rows of the pass: it uses one other than to exclude a value
 * or to test membership in the row's own collection.
 */
function matchesOn(predicate: Node, rows: readonly Variable[]): boolean {
  return rows.some((row) =>
    row.references.some(
      ({ identifier }) =>
        inside(identifier, predicate) && !excludes(identifier) && !holds(identifier),
    ),
  );
}

/** The comparison `node` is, when it involves a row of the outer pass. */
function comparisonWith(node: Node, outer: readonly Variable[]): Node | null {
  if (node.type !== "BinaryExpression" || !COMPARISONS.has(node.operator)) return null;
  return mentions(node, outer) ? node : null;
}

/** Whether a use of an inner row sits in a comparison with an outer row that is the condition of an `if`. */
function selects(identifier: Node, outer: readonly Variable[], body: Node): boolean {
  let comparison: Node | null = null;
  for (let node = identifier.parent; node; node = node.parent) {
    comparison ??= comparisonWith(node, outer);
    if (comparison && node.type === "IfStatement" && inside(comparison, node.test)) return true;
    if (node === body) break;
  }
  return false;
}

/**
 * Whether the condition of some `if` within `body` compares a row of the inner loop with one of
 * the outer pass: the loops select pairs of rows, as a join does. A comparison used elsewhere, to
 * sort every pair into buckets for instance, selects nothing.
 */
function comparesRows(
  inner: readonly Variable[],
  outer: readonly Variable[],
  body: ESTree.Statement,
): boolean {
  return inner.some((variable) =>
    variable.references.some(
      ({ identifier }) => inside(identifier, body) && selects(identifier, outer, body),
    ),
  );
}

/** An index read for every row of a pass: its name, and how it was built when that is known. */
type IndexRead = { readonly name: string; readonly origin: Origin | null };

/**
 * Reports a join written by hand: rows of one collection looked up for every row of another, by a
 * nested search, through an index built for the purpose, or in nested loops.
 */
export const preferJoin: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Prefer a typesafeql join over looking rows up for every row of another collection",
    },
    schema: [
      {
        type: "object",
        properties: { semiJoins: { type: "boolean" } },
        additionalProperties: false,
      },
    ],
    messages: {
      scan: "`{{inner}}.{{method}}()` searches `{{inner}}` again for every row of `{{outer}}`: a join written as a nested scan. Use typesafeql: `from({{outer}}).{{operator}}(…)`.",
      index:
        "`{{index}}` is an index built to look rows up for every row of `{{outer}}`: a join written by hand. Use typesafeql: `from({{outer}}).{{operator}}(…)` on the collection `{{index}}` was built from.",
      compositeKey:
        "`{{index}}` is read for every row of `{{outer}}` by a key glued into a string: a join on a composite key. Use typesafeql: `from({{outer}}).leftJoin(…)` with an array key, `(row) => [row.a, row.b]`.",
      asserted:
        "`{{search}}` asserts that every row of `{{outer}}` has its match: a join that must not drop rows. Use typesafeql: `from({{outer}}).joinOneUnsafe(…)`, which throws on a row without exactly one match.",
      loop: "This loop goes through `{{inner}}` again for every row of `{{outer}}` to match them: a join written as nested loops. Use typesafeql: `from({{outer}}).join(…)`, or `leftJoin` or `joinMany` to keep rows without a match.",
    },
  },
  create(context) {
    const [options] = context.options as readonly [{ readonly semiJoins?: boolean }?];
    /**
     * Whether to report a search or a lookup that only keeps or drops rows. Off by default: one
     * `filter` with a membership test reads well enough as it is.
     */
    const semiJoins = options?.semiJoins ?? false;
    const first = firstIn();

    /** Whether a pass is not a join's driving side: it splits rows over a fixed list, or scans. */
    const isAlgorithm = (iteration: Iteration): boolean =>
      isFixedList(iteration.source, context) || carriesState(iteration);

    /**
     * The join a search or a lookup in a pass stands for, or `null` when it is not reported: in a
     * `filter` it only keeps or drops the row, a semi-join, or an anti-join when negated.
     */
    function operatorIn(iteration: Iteration, node: Node, attaches: string | null): string | null {
      if (iteration.method !== "filter") return attaches;
      if (!semiJoins) return null;
      return isNegated(node) ? "antiJoin" : "semiJoin";
    }

    /** The pass a search runs in, when its predicate matches on the rows of the pass. */
    function searchedIn(call: MethodCall): Iteration | null {
      const [predicate] = call.args;
      if (!predicate || !isFunction(predicate) || predicate.params.length === 0) return null;
      const iteration = iterationOf(call.node, context);
      if (!iteration || isAlgorithm(iteration)) return null;
      return matchesOn(predicate, iteration.rows) ? iteration : null;
    }

    function scan(call: MethodCall, attaches: string | null): void {
      const iteration = searchedIn(call);
      const operator = iteration && operatorIn(iteration, call.node, attaches);
      if (!iteration || !operator || isOwnCollection(call.object, iteration, context)) return;
      if (operator === "leftJoin" && isAsserted(call.node, context))
        return reportAsserted(
          call.node,
          `${show(call.object, context)}.${call.method}(…)`,
          iteration,
        );
      context.report({
        node: call.node,
        messageId: "scan",
        data: {
          inner: show(call.object, context),
          outer: show(iteration.source, context),
          method: call.method,
          operator,
        },
      });
    }

    /**
     * What a keyed read in a pass reads, when that is an index: one built from a collection, or
     * any collection read by a key glued into a string. A collection of the row itself, or one
     * the pass also writes, an accumulator, is neither.
     */
    function indexRead(
      object: Node,
      key: Node,
      iteration: Iteration,
      keyed: Origin["keyed"],
    ): IndexRead | null {
      const variable = resolve(object, context);
      if (!variable) return null;
      if (declaredIn(variable, iteration.node) || filledIn(variable, iteration.node)) return null;
      const name = show(object, context);
      const origin = originOf(variable, iteration, context);
      if (origin?.keyed === keyed) return { name, origin };
      return isComposite(key) ? { name, origin: null } : null;
    }

    /** Reports a search or a lookup whose match the code asserts, for `joinOneUnsafe`. */
    function reportAsserted(node: Node, search: string, iteration: Iteration): void {
      const outer = show(iteration.source, context);
      context.report({ node, messageId: "asserted", data: { search, outer } });
    }

    function reportIndex(node: Node, iteration: Iteration, index: IndexRead, join: string): void {
      const data = { index: index.name, outer: show(iteration.source, context) };
      if (index.origin === null) return context.report({ node, messageId: "compositeKey", data });
      // Many rows per key attach as an array; in a filter the read only keeps or drops the row.
      const operator = index.origin.rows === "many" && join === "leftJoin" ? "joinMany" : join;
      if (operator === "leftJoin" && isAsserted(node, context)) {
        const read = node.type === "CallExpression" ? `${index.name}.get(…)` : `${index.name}[…]`;
        return reportAsserted(node, read, iteration);
      }
      context.report({ node, messageId: "index", data: { ...data, operator } });
    }

    /** A read of a keyed collection, `object.get(key)` or `object[key]`. */
    function lookup(node: Node, object: Node, key: Node, keyed: Origin["keyed"]): void {
      const iteration = iterationOf(node, context);
      // An entry fetched to be changed fills the index rather than reads it.
      if (!iteration || isMutated(node) || isAlgorithm(iteration)) return;
      const operator = operatorIn(iteration, node, "leftJoin");
      const lookedUp = keyExpression(key, iteration, context);
      if (!operator || !mentions(lookedUp, iteration.rows)) return;
      const index = indexRead(object, lookedUp, iteration, keyed);
      if (index && first(iteration.node, index.name)) reportIndex(node, iteration, index, operator);
    }

    return {
      CallExpression(node) {
        const call = methodCall(node);
        if (!call || inBrowserPage(node)) return;
        const attaches = SCANS.get(call.method);
        if (attaches !== undefined) scan(call, attaches);
        const [key] = call.args;
        if (call.method === "get" && key && call.args.length === 1)
          lookup(call.node, call.object, key, "map");
      },
      MemberExpression(node) {
        if (!node.computed) return;
        const user = node.parent;
        // A write, `index[key] = …`, fills the index; only reads are lookups.
        if (user?.type === "AssignmentExpression" && user.left === node) return;
        if (inBrowserPage(node)) return;
        lookup(node, unwrap(node.object), node.property, "object");
      },
      ForOfStatement(node) {
        const iteration = iterationOf(node, context);
        if (!iteration || node.left.type !== "VariableDeclaration") return;
        if (inBrowserPage(node) || isAlgorithm(iteration)) return;
        if (isOwnCollection(node.right, iteration, context)) return;
        const inner = context.sourceCode.getDeclaredVariables(node.left);
        if (!comparesRows(inner, iteration.rows, node.body)) return;
        context.report({
          node,
          messageId: "loop",
          data: { inner: show(node.right, context), outer: show(iteration.source, context) },
        });
      },
    };
  },
};
