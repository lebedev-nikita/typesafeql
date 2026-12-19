import { withColumn } from "./alias.ts";
import { KeyMap } from "./keys.ts";
import { reader, type Path, type PathValue } from "./path.ts";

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
function checkCondition<L, R>([on, rightKey]: Condition<L, R>): void {
  if (rightKey === undefined && on.length === 1)
    throw new TypeError(
      "A join predicate takes both rows, (row, other) => …; pass two key selectors to join by key",
    );
}

/**
 * Join keys given by column names: one name that both rows have, or pairs `{ left: right }` of a
 * left column and a right one, several pairs making a composite key.
 */
export type Columns = PropertyKey | object;

/** The condition as the join methods take it: key selectors, a predicate, or column names. */
export type On<L, R> = Condition<L, R> | readonly [columns: Columns];

/** What `joinMany`, `joinOne` and `joinOneUnsafe` take after the condition. */
export type JoinOptions<R, V, P = never> =
  | {
      /** The value of each match to put under the alias instead of the match. */
      readonly select?: (other: R) => V;
    }
  | {
      /** The column or dotted path of each match to put under the alias instead of the match. */
      readonly select: P & Path<R>;
    };

/** The value type produced by `JoinOptions.select`: `PathValue` for a path, otherwise `V`. */
export type Selected<R, V, P> = [P] extends [never]
  ? V
  : [P] extends [Path<R>]
    ? PathValue<R, P>
    : V;

/** Runtime options shape without conditional path types, keeping `Query` covariant. */
type RawJoinOptions<R> = {
  readonly select?: PropertyKey | ((other: R) => unknown);
};

/** The arguments after the sources: a condition, then options. */
export type JoinArgs<L, R> =
  | readonly [
      leftKey: (row: L) => unknown,
      rightKey: (other: R) => unknown,
      options?: RawJoinOptions<R> | undefined,
    ]
  | readonly [
      on: ((row: L, other: R) => unknown) | Columns,
      options?: RawJoinOptions<R> | undefined,
    ];

/** The condition and the selection of join arguments: two functions first are key selectors. */
export function splitOptions<L, R>(
  args: JoinArgs<L, R>,
): { on: On<L, R>; select: ((other: R) => unknown) | undefined } {
  const [first, second, third] = args;
  if (typeof first === "function" && typeof second === "function")
    return {
      on: [first as (row: L) => unknown, second],
      select: third?.select === undefined ? undefined : reader<R>(third.select),
    };
  const options = second as RawJoinOptions<R> | undefined;
  return {
    on: [first] as On<L, R>,
    select: options?.select === undefined ? undefined : reader<R>(options.select),
  };
}

/** The condition of a join, column names turned into key selectors; throws on a malformed one. */
export function conditionOf<L, R>(on: On<L, R>): Condition<L, R> {
  const [columns] = on;
  if (typeof columns === "function") {
    checkCondition(on as Condition<L, R>);
    return on as Condition<L, R>;
  }
  if (typeof columns !== "object") return byColumns([columns], [columns]);
  const pairs = Object.entries(columns as Readonly<Record<string, PropertyKey>>);
  if (pairs.length === 0)
    throw new TypeError("A join on columns needs at least one pair { leftColumn: rightColumn }");
  return byColumns(
    pairs.map(([left]) => left),
    pairs.map(([, right]) => right),
  );
}

/** Key selectors reading the columns or paths: the value of one path, or an array of several. */
function byColumns<L, R>(
  lefts: readonly PropertyKey[],
  rights: readonly PropertyKey[],
): Condition<L, R> {
  const read = (names: readonly PropertyKey[]): ((row: unknown) => unknown) => {
    if (names.length === 1) return reader(names[0]!);
    const reads = names.map((name) => reader(name));
    return (row) => reads.map((fn) => fn(row));
  };
  return [read(lefts), read(rights)];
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
 * match, `many` one row with the array of matches, `one` one row with its only match or `null`
 * for none or several, `oneUnsafe` the same throwing instead of giving `null`.
 */
export type JoinMode = "inner" | "left" | "many" | "one" | "oneUnsafe";

/** Adds the matching right rows to every left row under the alias. */
export function* joined<L, R>(
  left: Iterable<L>,
  alias: string,
  right: Iterable<R>,
  condition: Condition<L, R>,
  mode: JoinMode,
  select: (other: R) => unknown = (other) => other,
): Generator<object> {
  let rights: readonly R[] | undefined;
  let matches: Matches<L> | undefined;
  for (const row of left) {
    rights ??= [...right];
    matches ??= matcher(rights, condition);
    const found = matches(row);
    if (found.length !== 1 && (mode === "one" || mode === "oneUnsafe")) {
      if (mode === "oneUnsafe") throw notOne(alias, found.length, row, condition);
      yield withColumn(row, alias, null);
      continue;
    }
    if (mode === "many")
      yield withColumn(
        row,
        alias,
        found.map((i) => select(rights![i]!)),
      );
    else if (found.length > 0)
      for (const i of found) yield withColumn(row, alias, select(rights[i]!));
    else if (mode === "left") yield withColumn(row, alias, null);
  }
}

/** The error of `joinOneUnsafe` for a row with `count` matches, naming the key when there is one. */
function notOne<L, R>(
  alias: string,
  count: number,
  row: L,
  [on, rightKey]: Condition<L, R>,
): RangeError {
  const what =
    rightKey === undefined ? "a row" : `the key ${showKey((on as (row: L) => unknown)(row))}`;
  return new RangeError(
    `joinOneUnsafe: ${count} rows of "${alias}" match ${what}, exactly one is needed`,
  );
}

/** A key for an error message: JSON where it can be, bigints as literals. */
function showKey(key: unknown): string {
  if (typeof key === "bigint") return `${key}n`;
  try {
    const json = JSON.stringify(key, (_, value: unknown) =>
      typeof value === "bigint" ? `${value}n` : value,
    ) as string | undefined;
    return json ?? String(key);
  } catch {
    return String(key);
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

/**
 * What `zip` does when the two sides differ in length: `pad` keeps every row, with `null` once
 * the source has run out, and ignores the source's elements past the last row; `unsafe` throws.
 */
export type ZipMode = "pad" | "unsafe";

/** Pairs every left row with the element of the source at the same position. */
export function* zipped<L>(
  left: Iterable<L>,
  alias: string,
  right: Iterable<unknown>,
  mode: ZipMode,
): Generator<object> {
  let others: Iterator<unknown> | undefined;
  let count = 0;
  try {
    for (const row of left) {
      others ??= right[Symbol.iterator]();
      const other = others.next();
      if (other.done && mode === "unsafe")
        throw new RangeError(
          `zipUnsafe: "${alias}" ran out after ${count} elements, before the rows of the query`,
        );
      yield withColumn(row, alias, other.done ? null : other.value);
      count++;
    }
    others ??= right[Symbol.iterator]();
    if (mode === "unsafe" && !others.next().done)
      throw new RangeError(
        `zipUnsafe: "${alias}" has more elements than the ${count} rows of the query`,
      );
  } finally {
    others?.return?.();
  }
}
