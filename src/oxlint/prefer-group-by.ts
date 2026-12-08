import type { Context, ESTree, Rule, Variable } from "@oxlint/plugins";

import {
  entryRead,
  inside,
  iterationsOf,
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

const ARITHMETIC = new Set(["+=", "-=", "*=", "/=", "%=", "**="]);

const CONTAINERS = new Set(["Map", "Set", "WeakMap", "WeakSet", "Array"]);

/** The pass whose rows give the key, looking outwards from `node`. */
function passKeyedBy(node: Node, key: Node, context: Context): Iteration | null {
  for (const pass of iterationsOf(node, context))
    if (mentions(keyExpression(key, pass, context), pass.rows)) return pass;
  return null;
}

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
function collectsRows(value: Node, context: Context, seen = new Set<Variable>()): boolean {
  const expression = unwrap(value);
  if (isContainer(expression)) return true;
  if (expression.type === "LogicalExpression") return collectsRows(expression.right, context, seen);
  const variable = resolve(expression, context);
  if (variable === null || seen.has(variable)) return false;
  seen.add(variable);
  return valuesOf(variable).some((written) => collectsRows(written, context, seen));
}

/** Whether `parent` continues the member chain or the cast that `child` starts: `child.x`, `child!`. */
function continues(parent: Node, child: Node): boolean {
  if (parent.type === "MemberExpression") return parent.object === child;
  return unwrap(parent) !== parent;
}

/** The outermost member chain a reference is the root of: `group.totals.n` for `group`. */
function chainFrom(identifier: Node): Node {
  let target = identifier;
  for (let parent = target.parent; parent && continues(parent, target); parent = target.parent)
    target = parent;
  return target;
}

/** Whether an expression is the target of arithmetic in place: `target += 1`, `target++`. */
function isArithmeticTarget(target: Node): boolean {
  const user = target.parent;
  if (user?.type === "UpdateExpression") return true;
  if (user?.type !== "AssignmentExpression") return false;
  return user.left === target && ARITHMETIC.has(user.operator);
}

/** Whether a reference is the root of something totalled in place: `group.n += 1`, `cell[k]++`. */
function isTotalled(identifier: Node): boolean {
  const target = chainFrom(identifier);
  return target !== identifier && isArithmeticTarget(target);
}

/** The reads of entries of a keyed collection, `collection.get(…)`, within a pass. */
function readsIn(collection: Variable, pass: Iteration): ESTree.CallExpression[] {
  return collection.references.flatMap(({ identifier }) => {
    const read = inside(identifier, pass.node) ? entryRead(identifier) : null;
    return read ? [read] : [];
  });
}

/** The variables a declaration or an assignment gives a value to. */
function assignedBy(node: Node, context: Context): Variable[] {
  if (node.type === "VariableDeclarator") return context.sourceCode.getDeclaredVariables(node);
  if (node.type !== "AssignmentExpression") return [];
  const assigned = resolve(unwrap(node.left), context);
  return assigned ? [assigned] : [];
}

/** The variables of a pass that hold an entry read in it: `const total = totals.get(key) ?? 0`. */
function fetchedFrom(reads: readonly Node[], pass: Iteration, context: Context): Set<Variable> {
  const fetched = new Set<Variable>();
  for (const read of reads)
    for (let node = read.parent; node && node !== pass.node; node = node.parent)
      for (const variable of assignedBy(node, context)) fetched.add(variable);
  return fetched;
}

/** Whether an expression reads one of the entries, directly or through a variable that holds one. */
function computedFrom(
  value: Node,
  reads: readonly Node[],
  fetched: ReadonlySet<Variable>,
): boolean {
  if (reads.some((read) => inside(read, value))) return true;
  return [...fetched].some((entry) =>
    entry.references.some((reference) => reference.isRead() && inside(reference.identifier, value)),
  );
}

/**
 * Reports totals kept per key by hand: a Map or an object whose entries are read and updated for
 * every row. Collecting rows into arrays is left alone; `Map.groupBy` does that.
 */
export const preferGroupBy: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Prefer typesafeql groupBy with aggregates over totals kept per key by hand",
    },
    schema: [],
    messages: {
      accumulate:
        "This pass over `{{rows}}` keeps totals per key by hand. Use typesafeql: `from({{rows}}).groupBy(…).agg({ … })` for rows, or `.agg(byKey(…))` or `.agg(record(…))` for a Map or an object of totals.",
    },
  },
  create(context) {
    const reported = new Set<Node>();
    const report = (node: Node, pass: Iteration): void => {
      if (reported.has(pass.node)) return;
      reported.add(pass.node);
      context.report({ node, messageId: "accumulate", data: { rows: show(pass.source, context) } });
    };

    /**
     * Whether the value written to an entry is computed from the entry read in the same pass. An
     * entry written without being read is an index being built. An entry fetched or created and
     * written back as it is counts only when the pass totals its fields: otherwise it is a state
     * or a cache per key.
     */
    function foldsEntry(collection: Node, value: Node, pass: Iteration): boolean {
      const variable = resolve(collection, context);
      if (!variable) {
        const text = context.sourceCode.getText(collection);
        return context.sourceCode.getText(value).includes(`${text}.get(`);
      }
      const reads = readsIn(variable, pass);
      if (reads.length === 0) return false;
      const fetched = fetchedFrom(reads, pass, context);
      const written = resolve(unwrap(value), context);
      if (!written || !fetched.has(written)) return computedFrom(value, reads, fetched);
      return written.references.some(
        ({ identifier }) => inside(identifier, pass.node) && isTotalled(identifier),
      );
    }

    /** `collection.set(key, value)` where the key comes from a row. */
    function entryWrite(call: MethodCall): void {
      const [key, value] = call.args;
      if (!key || !value) return;
      const pass = passKeyedBy(call.node, key, context);
      if (!pass || collectsRows(value, context)) return;
      if (foldsEntry(call.object, value, pass)) report(call.node, pass);
    }

    /** `target[key]` updated from its own value, where the key comes from a row. */
    function update(node: Node, target: Node): void {
      const member = unwrap(target);
      if (member.type !== "MemberExpression" || !member.computed) return;
      const pass = passKeyedBy(node, member.property, context);
      if (!pass) return;
      // A property of the row itself is not a total.
      const root = rootVariable(member.object, context);
      if (root && pass.rows.includes(root)) return;
      report(node, pass);
    }

    /** `totals[key] = (totals[key] ?? 0) + n`: an assignment that reads the entry it writes. */
    function rewritesEntry(node: ESTree.AssignmentExpression): boolean {
      if (node.operator !== "=" || collectsRows(node.right, context)) return false;
      const written = context.sourceCode.getText(unwrap(node.left));
      return context.sourceCode.getText(node.right).includes(written);
    }

    return {
      CallExpression(node) {
        const call = methodCall(node);
        if (call?.method === "set") entryWrite(call);
      },
      AssignmentExpression(node) {
        if (ARITHMETIC.has(node.operator) || rewritesEntry(node)) update(node, node.left);
      },
      UpdateExpression(node) {
        update(node, node.argument);
      },
    };
  },
};
