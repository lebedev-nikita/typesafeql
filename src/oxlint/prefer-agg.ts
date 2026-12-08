import type { Rule, Variable } from "@oxlint/plugins";

import {
  inBrowserPage,
  isNamed,
  methodCall,
  rootVariable,
  show,
  unwrap,
  type MethodCall,
  type Node,
} from "./ast.ts";

/** Calls that narrow or reshape a collection before it is folded; the pass is still over it. */
const NARROWING = new Set(["filter", "map", "flatMap"]);

/** The collection `Math.max(...rows.map(…))` or `Math.min(…)` goes through. */
function extremeOf(call: MethodCall): Node | null {
  const [spread] = call.args;
  if (call.method !== "max" && call.method !== "min") return null;
  if (!isNamed(call.object, "Math") || call.args.length !== 1) return null;
  const mapped = spread?.type === "SpreadElement" ? methodCall(spread.argument) : null;
  return mapped?.method === "map" ? mapped.object : null;
}

/** The collection a call folds into one value: `rows.reduce(…)`, `Math.max(...rows.map(…))`. */
function foldedBy(call: MethodCall): Node | null {
  if (call.method === "reduce" || call.method === "reduceRight") return call.object;
  return extremeOf(call);
}

/** The collection `rows.filter(…).length` counts in. */
function countedIn(node: Node): Node | null {
  if (node.type !== "MemberExpression" || node.computed) return null;
  if (node.property.type !== "Identifier" || node.property.name !== "length") return null;
  const filtered = methodCall(node.object);
  return filtered?.method === "filter" ? filtered.object : null;
}

/** The collection under the calls that narrow or reshape it: `rows` in `rows.filter(…).map(…)`. */
function baseOf(collection: Node): Node {
  let base = unwrap(collection);
  for (let call = methodCall(base); call && NARROWING.has(call.method); call = methodCall(base))
    base = call.object;
  return base;
}

/** Calls that list a collection without computing it anew: `Object.values(stats)`. */
const LISTS = new Set(["Object.keys", "Object.values", "Object.entries", "Array.from"]);

/**
 * Whether an expression names the same collection every time it runs: a variable, members of one,
 * or a listing of such, `Object.values(stats)`. A call or an `await` computes a new one each time,
 * so totals over it in separate passes may count different data.
 */
function isStable(expression: Node): boolean {
  const node = unwrap(expression);
  if (node.type === "Identifier" || node.type === "ThisExpression") return true;
  if (node.type !== "MemberExpression") return isStableList(node);
  const property = !node.computed || node.property.type === "Literal" || isStable(node.property);
  return property && isStable(node.object);
}

/** Whether a call lists a stable collection: `Object.values(stats)`, `Array.from(rows)`. */
function isStableList(node: Node): boolean {
  const call = methodCall(node);
  const [argument, ...rest] = call?.args ?? [];
  if (!call || call.object.type !== "Identifier" || !argument || rest.length > 0) return false;
  return LISTS.has(`${call.object.name}.${call.method}`) && isStable(argument);
}

/**
 * Reports several totals computed over one collection in separate passes: `reduce`,
 * `filter(…).length` and `Math.max(...rows.map(…))`, three or more by default.
 */
export const preferAgg: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Prefer one typesafeql agg over several separate passes that each compute a total",
    },
    schema: [
      {
        type: "object",
        properties: { min: { type: "integer", minimum: 2 } },
        additionalProperties: false,
      },
    ],
    messages: {
      passes:
        "{{count}} separate passes compute totals over `{{rows}}`. Use typesafeql to fold them in one: `from({{rows}}).agg({ … })`.",
    },
  },
  create(context) {
    const [options] = context.options as readonly [{ readonly min?: number }?];
    const min = options?.min ?? 3;
    /** The folds of every collection, by the variable it starts from and its source text. */
    const folds = new Map<Variable | null, Map<string, Node[]>>();

    function fold(node: Node, collection: Node | null): void {
      if (collection === null || inBrowserPage(node)) return;
      const base = baseOf(collection);
      if (!isStable(base)) return;
      const root = rootVariable(base, context);
      const byText = folds.get(root) ?? new Map<string, Node[]>();
      folds.set(root, byText);
      const text = show(base, context);
      byText.set(text, [...(byText.get(text) ?? []), node]);
    }

    return {
      CallExpression(node) {
        const call = methodCall(node);
        if (call) fold(node, foldedBy(call));
      },
      MemberExpression(node) {
        fold(node, countedIn(node));
      },
      "Program:exit"() {
        for (const byText of folds.values())
          for (const [rows, nodes] of byText) {
            const [first] = nodes;
            if (!first || nodes.length < min) continue;
            context.report({
              node: first,
              messageId: "passes",
              data: { rows, count: nodes.length },
            });
          }
      },
    };
  },
};
