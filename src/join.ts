import { withColumn } from "./alias.ts";
import { KeyMap } from "./keys.ts";

/**
 * How a join matches rows: two key selectors (a hash join) or one predicate of both rows (a
 * nested loop). The predicate form gets no second argument.
 */
export type Condition<L, R> =
  | readonly [leftKey: (row: L) => unknown, rightKey: (other: R) => unknown]
  | readonly [on: (row: L, other: R) => unknown, rightKey?: undefined];

/**
 * Throws when the predicate form gets a function of one parameter: the first of two key selectors
 * whose second is missing. As a predicate it would ignore the other row and accept every pair.
 */
export function checkCondition<L, R>([on, rightKey]: Condition<L, R>): void {
  if (rightKey === undefined && on.length === 1)
    throw new TypeError(
      "A join predicate takes both rows, (row, other) => …; pass two key selectors to join by key",
    );
}

/** The positions of the right rows that match a left row, in right order. */
type Matches<L> = (row: L) => readonly number[];

/** Finds the matches of left rows among the right rows of one run. */
function matcher<L, R>(rights: readonly R[], [on, rightKey]: Condition<L, R>): Matches<L> {
  if (rightKey === undefined) {
    // Nested loop: every right row for every left row.
    return (row) => {
      const found: number[] = [];
      rights.forEach((other, i) => {
        if (on(row, other)) found.push(i);
      });
      return found;
    };
  }
  // Hash join: index the right rows by key once.
  const index = new KeyMap<number[]>();
  rights.forEach((other, i) => {
    const key = rightKey(other);
    const bucket = index.get(key);
    if (bucket) bucket.push(i);
    else index.set(key, [i]);
  });
  const leftKey = on as (row: L) => unknown;
  return (row) => index.get(leftKey(row)) ?? [];
}

/**
 * What a join yields for a left row: `inner` a row per match, `left` also a row with `null` for no
 * match, `many` one row with the array of matches.
 */
export type JoinMode = "inner" | "left" | "many";

/** Adds the matching right rows to every left row under the alias. */
export function* joined<L, R>(
  left: Iterable<L>,
  alias: string,
  right: Iterable<R>,
  condition: Condition<L, R>,
  mode: JoinMode,
): Generator<object> {
  let rights: readonly R[] | undefined;
  let matches: Matches<L> | undefined;
  for (const row of left) {
    rights ??= [...right];
    matches ??= matcher(rights, condition);
    const found = matches(row);
    if (mode === "many")
      yield withColumn(
        row,
        alias,
        found.map((i) => rights![i]),
      );
    else if (found.length > 0) for (const i of found) yield withColumn(row, alias, rights[i]);
    else if (mode === "left") yield withColumn(row, alias, null);
  }
}

/**
 * Pairs left and right rows under their aliases; a row of either side without a match comes once
 * with `null` for the other side, the unmatched right rows after all left rows.
 */
export function* fullJoined<L, R>(
  [leftAlias, left]: readonly [string, Iterable<L>],
  [rightAlias, right]: readonly [string, Iterable<R>],
  condition: Condition<L, R>,
): Generator<object> {
  const rights = [...right];
  const matches = matcher(rights, condition);
  const matched = new Set<number>();
  for (const row of left) {
    const found = matches(row);
    if (found.length === 0) yield { [leftAlias]: row, [rightAlias]: null };
    for (const i of found) {
      matched.add(i);
      yield { [leftAlias]: row, [rightAlias]: rights[i] };
    }
  }
  for (const [i, other] of rights.entries())
    if (!matched.has(i)) yield { [leftAlias]: null, [rightAlias]: other };
}

/** Whether a left row has a match on the right side. */
function existence<L, R>(right: Iterable<R>, [on, rightKey]: Condition<L, R>): (row: L) => boolean {
  if (rightKey === undefined) {
    const others = [...right];
    return (row) => others.some((other) => on(row, other));
  }
  const keys = new KeyMap<true>();
  for (const other of right) keys.set(rightKey(other), true);
  return (row) => keys.has((on as (row: L) => unknown)(row));
}

/** Keeps the left rows that have a match (`keep` true) or that have none (`keep` false). */
export function* semiJoined<L, R>(
  left: Iterable<L>,
  right: Iterable<R>,
  condition: Condition<L, R>,
  keep: boolean,
): Generator<L> {
  let exists: ((row: L) => boolean) | undefined;
  for (const row of left) {
    exists ??= existence(right, condition);
    if (exists(row) === keep) yield row;
  }
}

/** Pairs every left row with each element of the source, or of the source the function gives it. */
export function* crossJoined<L>(
  left: Iterable<L>,
  alias: string,
  source: Iterable<unknown> | ((row: L) => Iterable<unknown>),
): Generator<object> {
  let others: readonly unknown[] | undefined;
  for (const row of left) {
    const elements = typeof source === "function" ? source(row) : (others ??= [...source]);
    for (const other of elements) yield withColumn(row, alias, other);
  }
}
