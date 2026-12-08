import type { Rule } from "@oxlint/plugins";

import { firstIn, iterationOf, resolve, show, unwrap, type Iteration, type Node } from "./ast.ts";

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

/**
 * Reports a neighbouring row read by position inside a pass over the same collection:
 * `rows[index - 1]` and `rows[index + 1]` in a callback that takes the index.
 */
export const preferWindow: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Prefer typesafeql window functions over reading the previous or next row by position",
    },
    schema: [],
    messages: {
      neighbour:
        "This reads the {{which}} row of `{{rows}}` by position. Use typesafeql: `from({{rows}}).window({ … }, { {{which}}: {{fn}}((row) => …) })`.",
    },
  },
  create(context) {
    const first = firstIn();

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

    return {
      MemberExpression(node) {
        const found = node.computed ? neighbourOf(node.property) : null;
        const iteration = found && passAt(node, found.position);
        if (!found || !iteration || !isWhole(unwrap(node.object), iteration)) return;
        if (!first(iteration.node, found.fn)) return;
        context.report({
          node,
          messageId: "neighbour",
          data: {
            rows: show(iteration.source, context),
            fn: found.fn,
            which: found.fn === "lag" ? "previous" : "next",
          },
        });
      },
    };
  },
};
