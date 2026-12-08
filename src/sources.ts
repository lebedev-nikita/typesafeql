import { single } from "./alias.ts";
import { conditionOf, fullJoined, type On } from "./join.ts";
import { Query } from "./query.ts";
import type {
  BothRows,
  DistinctAliases,
  ElementOf,
  Joined,
  KeyColumns,
  OneAlias,
  OtherKey,
  Outer,
  Sources,
} from "./types.ts";

/**
 * Start a query over an iterable, whose elements become the rows. A sources object
 * `{ alias: iterable }`, with exactly one alias, gives rows `{ alias: element }` instead, ready to
 * join further named sources. Nothing is read until the query runs, and every run reads the
 * source again: arrays, Maps and other queries can run many times, a one-shot iterator once.
 */
export function from<T>(source: Iterable<T>): Query<T>;
export function from<S extends Sources>(sources: S & OneAlias<S>): Query<Joined<S>>;
export function from(source: Iterable<unknown> | Sources): Query<unknown> {
  // A string is an iterable too, and `in` throws on a primitive.
  if (typeof source === "string" || Symbol.iterator in source) return new Query(() => source);
  const [alias, rows] = single(source);
  return new Query(function* () {
    for (const row of rows) yield { [alias]: row };
  });
}

/**
 * Join two named sources keeping every row of both (SQL `FULL OUTER JOIN`). Each row has both
 * aliases; a row without a match comes once, with `null` in place of the other side, so the row
 * type is a union in which a `null` on one side proves the other present.
 *
 * Two key selectors run as a hash join, one predicate of both rows as a nested loop; matching
 * works as in `Query.join`. Rows come in left order, each with its matches in right order, then
 * the right rows nothing matched. Streams the left side and reads the right side once per run.
 */
export function fullJoin<A extends Sources, B extends Sources, const K, const R>(
  left: A,
  right: B,
  leftKey: (row: ElementOf<A[keyof A]>) => K,
  rightKey: OtherKey<ElementOf<B[keyof B]>, K, R> &
    OneAlias<A> &
    OneAlias<B> &
    DistinctAliases<A, B>,
): Query<Outer<A & B>>;
export function fullJoin<
  A extends Sources,
  B extends Sources,
  F extends (row: ElementOf<A[keyof A]>, other: ElementOf<B[keyof B]>) => unknown,
>(
  left: A,
  right: B,
  on: F & OneAlias<A> & OneAlias<B> & DistinctAliases<A, B> & BothRows<F>,
): Query<Outer<A & B>>;
export function fullJoin<A extends Sources, B extends Sources>(
  left: A,
  right: B,
  on: KeyColumns<ElementOf<A[keyof A]>, ElementOf<B[keyof B]>> &
    OneAlias<A> &
    OneAlias<B> &
    DistinctAliases<A, B>,
): Query<Outer<A & B>>;
export function fullJoin(
  left: Sources,
  right: Sources,
  ...on: On<unknown, unknown>
): Query<unknown> {
  const leftSource = single(left);
  const rightSource = single(right);
  if (leftSource[0] === rightSource[0])
    throw new TypeError(
      `The two sides of a full join need different aliases, got "${leftSource[0]}" twice`,
    );
  const condition = conditionOf(on);
  return new Query(() => fullJoined(leftSource, rightSource, condition));
}

/** A row of {@link entries}. */
export type Entry<K, V> = { key: K; value: V };

/**
 * The entries of a `Map`, or the own enumerable string-keyed properties of a plain object, as rows
 * `{ key, value }`, keeping the key type. The result can be iterated again and reads the current
 * contents every time, so a query over it stays re-runnable.
 */
export function entries<K, V>(source: ReadonlyMap<K, V>): Iterable<Entry<K, V>>;
export function entries<K extends string, V>(
  source: Readonly<Partial<Record<K, V>>>,
): Iterable<Entry<K, V>>;
export function entries(
  source: ReadonlyMap<unknown, unknown> | Readonly<Record<string, unknown>>,
): Iterable<Entry<unknown, unknown>> {
  return {
    *[Symbol.iterator]() {
      const pairs = source instanceof Map ? source : Object.entries(source);
      for (const [key, value] of pairs) yield { key, value };
    },
  };
}
