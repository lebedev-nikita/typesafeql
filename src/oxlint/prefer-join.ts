import type { Context, ESTree, Rule, Variable } from "@oxlint/plugins";

import {
  declaredIn,
  filledIn,
  firstIn,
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

/** An index made by a constructor or a literal: `new Map(entries)`, or an empty one filled later. */
function constructed(init: Node, filledElsewhere: () => boolean): Origin | null {
  if (init.type === "NewExpression" && isNamed(init.callee, "Map"))
    return init.arguments.length > 0 || filledElsewhere() ? { rows: "one", keyed: "map" } : null;
  if (init.type !== "ObjectExpression" || init.properties.length > 0) return null;
  return filledElsewhere() ? { rows: "one", keyed: "object" } : null;
}

/** An index made by a call: `Object.fromEntries(…)`, `Map.groupBy(…)`, `Object.groupBy(…)`. */
function produced(init: Node): Origin | null {
  const call = methodCall(init);
  if (call?.object.type !== "Identifier") return null;
  return FACTORIES.get(`${call.object.name}.${call.method}`) ?? null;
}

/**
 * Whether the variable is an index built from a collection: a `Map` or object constructed from
 * entries, a `groupBy`, or an empty one filled outside the pass that reads it.
 */
function originOf(variable: Variable, reader: Iteration): Origin | null {
  const declarator = variable.defs[0]?.node;
  if (declarator?.type !== "VariableDeclarator" || !declarator.init) return null;
  const init = unwrap(declarator.init);
  const filledElsewhere = () =>
    variable.references.some(
      ({ identifier }) => isFill(identifier) && !inside(identifier, reader.node),
    );
  return constructed(init, filledElsewhere) ?? produced(init);
}

/** Whether a key is glued from two or more values: `${a}:${b}`. */
const isComposite = (key: Node): boolean =>
  key.type === "TemplateLiteral" && key.expressions.length >= 2;

/**
 * Whether a collection is not another collection to join: it belongs to the row of the pass, is
 * made inside it, or is grown by the pass itself, as the list of items seen so far.
 */
function isOwnCollection(collection: Node, iteration: Iteration, context: Context): boolean {
  const root = rootVariable(collection, context);
  if (root === null) return false;
  if (iteration.rows.includes(root)) return true;
  return declaredIn(root, iteration.node) || filledIn(root, iteration.node);
}

/** Whether a use of a row is an operand of `!==`, which only excludes a value. */
function excludes(identifier: Node): boolean {
  const user = identifier.parent;
  if (user?.type !== "BinaryExpression") return false;
  return user.operator === "!==" || user.operator === "!=";
}

/** Whether a predicate matches on the rows of the pass: it uses one other than to exclude it. */
function matchesOn(predicate: Node, rows: readonly Variable[]): boolean {
  return rows.some((row) =>
    row.references.some(({ identifier }) => inside(identifier, predicate) && !excludes(identifier)),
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
      return iteration && matchesOn(predicate, iteration.rows) ? iteration : null;
    }

    function scan(call: MethodCall, attaches: string | null): void {
      const iteration = searchedIn(call);
      const operator = iteration && operatorIn(iteration, call.node, attaches);
      if (!iteration || !operator || isOwnCollection(call.object, iteration, context)) return;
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
      const origin = originOf(variable, iteration);
      if (origin?.keyed === keyed) return { name, origin };
      return isComposite(key) ? { name, origin: null } : null;
    }

    function reportIndex(node: Node, iteration: Iteration, index: IndexRead, join: string): void {
      const data = { index: index.name, outer: show(iteration.source, context) };
      if (index.origin === null) return context.report({ node, messageId: "compositeKey", data });
      // Many rows per key attach as an array; in a filter the read only keeps or drops the row.
      const operator = index.origin.rows === "many" && join === "leftJoin" ? "joinMany" : join;
      context.report({ node, messageId: "index", data: { ...data, operator } });
    }

    /** A read of a keyed collection, `object.get(key)` or `object[key]`. */
    function lookup(node: Node, object: Node, key: Node, keyed: Origin["keyed"]): void {
      const iteration = iterationOf(node, context);
      // An entry fetched to be changed fills the index rather than reads it.
      if (!iteration || isMutated(node)) return;
      const operator = operatorIn(iteration, node, "leftJoin");
      const lookedUp = keyExpression(key, iteration, context);
      if (!operator || !mentions(lookedUp, iteration.rows)) return;
      const index = indexRead(object, lookedUp, iteration, keyed);
      if (index && first(iteration.node, index.name)) reportIndex(node, iteration, index, operator);
    }

    return {
      CallExpression(node) {
        const call = methodCall(node);
        if (!call) return;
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
        lookup(node, unwrap(node.object), node.property, "object");
      },
      ForOfStatement(node) {
        const iteration = iterationOf(node, context);
        if (!iteration || node.left.type !== "VariableDeclaration") return;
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
