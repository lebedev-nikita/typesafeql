import type { ESTree, Rule } from "@oxlint/plugins";

import type { Context } from "@oxlint/plugins";

import {
  inBrowserPage,
  isFunction,
  isNamed,
  iterationOf,
  mentions,
  methodCall,
  resolve,
  show,
  unwrap,
  type Iteration,
  type MethodCall,
  type Node,
} from "./ast.ts";

const isDistance = (node: Node): boolean =>
  node.type === "Literal" && typeof node.value === "number" && node.value > 0;

/** A position some rows away from another: the expression it starts from, and which way it goes. */
type Neighbour = { readonly position: Node; readonly fn: "lag" | "lead" };

/** `position - 1`, `position + 1` or `1 + position`, as the neighbour it reads. */
function neighbourOf(property: Node): Neighbour | null {
  const offset = unwrap(property);
  if (offset.type !== "BinaryExpression") return null;
  if (offset.operator === "-")
    return isDistance(offset.right) ? { position: unwrap(offset.left), fn: "lag" } : null;
  if (offset.operator !== "+") return null;
  if (isDistance(offset.right)) return { position: unwrap(offset.left), fn: "lead" };
  return isDistance(offset.left) ? { position: unwrap(offset.right), fn: "lead" } : null;
}

const EQUALITY = new Set(["===", "!==", "==", "!="]);

const EQUALS = new Set(["===", "=="]);

/** The expression `node` is the value of, above optional chains, non-null assertions and casts. */
function above(node: Node): Node {
  let outer = node;
  while (outer.parent && unwrap(outer.parent) !== outer.parent) outer = outer.parent;
  return outer;
}

/** The column read from a row, `rows[i - 1].team` gives "team", as the member expression. */
function columnOf(row: Node): ESTree.MemberExpression | null {
  const member = above(row).parent;
  if (member?.type !== "MemberExpression" || member.computed || member.object !== above(row))
    return null;
  return member.property.type === "Identifier" ? member : null;
}

/** The name of a column read by a member expression. */
const nameOf = (member: ESTree.MemberExpression): string =>
  member.property.type === "Identifier" ? member.property.name : "";

/** The argument of `Math.max(…)` or `Math.min(…)`, when it is one spread collection. */
function spreadInExtreme(node: Node): Node | null {
  const call = methodCall(node);
  if (!call || !isNamed(call.object, "Math")) return null;
  if (call.method !== "max" && call.method !== "min") return null;
  const [spread, ...rest] = call.args;
  return spread?.type === "SpreadElement" && rest.length === 0 ? spread.argument : null;
}

/** The collection `Math.max(...rows.map(…))` or `Math.min(…)` takes its extreme over. */
function extremeOver(node: Node): Node | null {
  const spread = spreadInExtreme(node);
  const mapped = spread && methodCall(spread);
  return mapped?.method === "map" ? mapped.object : null;
}

/** The collection an extreme is taken over: in place, or in the variable that holds it. */
function extremeOf(node: Node, context: Context): Node | null {
  const direct = extremeOver(unwrap(node));
  if (direct) return direct;
  const declarator = resolve(unwrap(node), context)?.defs[0]?.node;
  return declarator?.type === "VariableDeclarator" && declarator.init
    ? extremeOver(unwrap(declarator.init))
    : null;
}

/** The collection a copy is made of, `[...rows]`, or the expression itself when it is no copy. */
function copiedFrom(collection: Node): Node | null {
  if (collection.type !== "ArrayExpression") return collection;
  const [only, ...rest] = collection.elements;
  return only?.type === "SpreadElement" && rest.length === 0 ? only.argument : null;
}

/** Whether a member is read at the literal position 0, `rows[0]`. */
const atStart = (node: ESTree.MemberExpression): boolean => {
  const index = unwrap(node.property);
  return node.computed && index.type === "Literal" && index.value === 0;
};

/** The collection a sort picks its first row from, `[...rows].sort(…)[0]`, without the copy. */
function sortedFirst(node: ESTree.MemberExpression): Node | null {
  const call = atStart(node) ? methodCall(node.object) : null;
  if (call?.method !== "sort" && call?.method !== "toSorted") return null;
  return copiedFrom(call.object);
}

/** The equality a predicate returns as its expression body, `(row) => row.score === max`. */
function equalityIn(
  predicate: Node | undefined,
): { readonly left: Node; readonly right: Node } | null {
  if (!predicate || !isFunction(predicate)) return null;
  const { body } = predicate;
  if (!body || body.type === "BlockStatement") return null;
  const comparison = unwrap(body);
  return comparison.type === "BinaryExpression" && EQUALS.has(comparison.operator)
    ? { left: comparison.left, right: comparison.right }
    : null;
}

/** A neighbour read in a pass: the access by position and which way it looks. */
type Read = { readonly node: Node; readonly fn: "lag" | "lead"; readonly pass: Iteration };

/**
 * Reports the previous or next row of the same group read by position inside a pass over the same
 * collection: a neighbour, `rows[index - 1]`, compared with the current row on one column, the
 * group, while another of its columns is read, the value. That is `lag` or `lead` partitioned by
 * the column. A neighbour read without such a group is left to plain JavaScript.
 */
export const preferWindow: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Prefer typesafeql window functions over reading the previous or next row of a group by position, or picking the best rows of each group by hand",
    },
    schema: [],
    messages: {
      best: "`{{rows}}.filter()` keeps the rows of `{{rows}}` with the greatest or least value, for every row of `{{outer}}`: the best rows of each group, ties included. Use typesafeql: `window({ partitionBy: …, orderBy: desc(…) }, { place: rank() })`, then `where((row) => row.place === 1)`; without ties, `orderBy(desc(…)).distinct(…)`.",
      sorted:
        "This sorts `{{rows}}` to pick its first row, for every row of `{{outer}}`: the best row of each group. Use typesafeql: `first(desc(…))` inside `agg`, or `orderBy(desc(…)).distinct(…)`.",
      neighbour:
        "This reads the {{which}} row of `{{rows}}` within a group of equal `{{key}}`. Use typesafeql: `from({{rows}}).window({ partitionBy: (row) => row.{{key}} }, { {{which}}: {{fn}}((row) => …) })`.",
    },
  },
  create(context) {
    /** The neighbour reads of every pass, by pass and direction. */
    const reads = new Map<Node, Record<Read["fn"], Read[]>>();

    /** The pass `node` runs in, when `position` is the position of its current row. */
    function passAt(node: Node, position: Node): Iteration | null {
      const iteration = iterationOf(node, context);
      const index = resolve(position, context);
      return iteration && index && iteration.index.includes(index) ? iteration : null;
    }

    /** Whether `object` is the collection of the pass, by name or as the callback's third parameter. */
    function isWhole(object: Node, iteration: Iteration): boolean {
      const whole = resolve(object, context);
      if (whole !== null && iteration.array.includes(whole)) return true;
      return show(object, context) === show(iteration.source, context);
    }

    /** Whether an expression is the column `name` of the current row: `row.name`, or `name` destructured. */
    function isRowColumn(expression: Node, name: string, pass: Iteration): boolean {
      const node = unwrap(expression);
      const target = node.type === "MemberExpression" ? unwrap(node.object) : node;
      if (node.type === "MemberExpression" && (node.computed || nameOf(node) !== name))
        return false;
      if (node.type !== "MemberExpression" && !isNamed(node, name)) return false;
      const variable = resolve(target, context);
      return variable !== null && pass.rows.includes(variable);
    }

    /** The column on which a neighbour is compared with the current row for equality, if any. */
    function groupOf(member: ESTree.MemberExpression, pass: Iteration): string | null {
      const value = above(member);
      const comparison = value.parent;
      if (comparison?.type !== "BinaryExpression" || !EQUALITY.has(comparison.operator))
        return null;
      const other = comparison.left === value ? comparison.right : comparison.left;
      return isRowColumn(other, nameOf(member), pass) ? nameOf(member) : null;
    }

    /** Reports a pass whose neighbour reads compare a group and read another column. */
    function judge(found: readonly Read[]): void {
      const [head] = found;
      if (!head) return;
      const columns = found.flatMap(({ node }) => {
        const member = columnOf(node);
        return member ? [member] : [];
      });
      const key = columns.map((member) => groupOf(member, head.pass)).find((k) => k !== null);
      if (!key || !columns.some((member) => nameOf(member) !== key)) return;
      context.report({
        node: head.node,
        messageId: "neighbour",
        data: {
          rows: show(head.pass.source, context),
          fn: head.fn,
          key,
          which: head.fn === "lag" ? "previous" : "next",
        },
      });
    }

    /**
     * Reports the best rows of each group picked by hand inside a pass over the groups: a filter on
     * the greatest value of the same collection, or the first row of a sort of the row's own
     * collection. Over one collection outside any pass, both are plain JavaScript.
     */
    function best(node: ESTree.CallExpression): void {
      const call = methodCall(node);
      const over = call && extremeFiltered(call);
      const pass = over && iterationOf(node, context);
      if (!call || !over || !pass || inBrowserPage(node)) return;
      const rows = show(call.object, context);
      if (show(over, context) !== rows) return;
      context.report({
        node,
        messageId: "best",
        data: { rows, outer: show(pass.source, context) },
      });
    }

    /** The collection whose extreme a `filter` compares its rows with, `max` in `x === max`. */
    function extremeFiltered(call: MethodCall): Node | null {
      const comparison = call.method === "filter" ? equalityIn(call.args[0]) : null;
      if (!comparison) return null;
      return extremeOf(comparison.left, context) ?? extremeOf(comparison.right, context);
    }

    function sorted(node: ESTree.MemberExpression): void {
      const collection = sortedFirst(node);
      const pass = collection && iterationOf(node, context);
      if (!collection || !pass || !mentions(collection, pass.rows) || inBrowserPage(node)) return;
      const data = { rows: show(collection, context), outer: show(pass.source, context) };
      context.report({ node, messageId: "sorted", data });
    }

    return {
      CallExpression: best,
      MemberExpression(node) {
        sorted(node);
        const found = node.computed ? neighbourOf(node.property) : null;
        const pass = found && passAt(node, found.position);
        if (!found || !pass || !isWhole(unwrap(node.object), pass) || inBrowserPage(node)) return;
        const byWay = reads.get(pass.node) ?? { lag: [], lead: [] };
        reads.set(pass.node, byWay);
        byWay[found.fn].push({ node, fn: found.fn, pass });
      },
      "Program:exit"() {
        for (const { lag, lead } of reads.values()) {
          judge(lag);
          judge(lead);
        }
      },
    };
  },
};
