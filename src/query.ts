import { Aggregate, byKey, compile, type Spec } from "./aggregate.ts";
import {
  conditionOf,
  crossJoined,
  splitOptions,
  joined,
  semiJoined,
  zipped,
  type JoinArgs,
  type JoinMode,
  type JoinOptions,
  type On,
  type Selected,
  type ZipMode,
} from "./join.ts";
import { Index, KeyMap } from "./keys.ts";
import { comparator, compare, type Orderable, type OrderKey, type Present } from "./order.ts";
import {
  checkFrame,
  WindowFunction,
  windowed,
  type Over,
  type RawOver,
  type WindowColumns,
} from "./window.ts";
import {
  projector,
  reader,
  type Path,
  type PathMap,
  type PathTo,
  type PathValue,
  type Projected,
} from "./path.ts";
import { single } from "./alias.ts";
import type {
  Aliased,
  BothRows,
  ElementOf,
  Joined,
  KeyColumns,
  Merge,
  NewAlias,
  Nullable,
  OneAlias,
  OtherKey,
  RecordOf,
  Simplify,
  SomeColumns,
  Sources,
} from "./types.ts";

/**
 * The groups of `whereMax` and `whereMin`: a column, several columns, or a function that gives each
 * row a key. Without it, the whole query is one group.
 */
export type Per<Row> = {
  readonly per?: Path<Row> | readonly Path<Row>[] | ((row: Row) => unknown);
};

/**
 * A lazy query over rows of type `Row`; start one with `from` or `fullJoin`. Building a query runs
 * nothing. Every iteration runs the whole pipeline again, so a query is re-runnable as long as its
 * sources are re-iterable (arrays, Maps, other queries; not a one-shot generator).
 *
 * `where`, `select`, `crossJoin`, `limit`, `offset`, `distinct` and the left side of joins stream:
 * they pull rows one at a time. The right side of a join is read once per run; `orderBy`, `window`
 * and `groupBy` read all their rows first.
 */
export class Query<Row> implements Iterable<Row> {
  readonly #run: () => Iterable<Row>;

  /** @internal Use `from`. */
  constructor(run: () => Iterable<Row>) {
    this.#run = run;
  }

  /** Run the query; each iteration runs it again. */
  [Symbol.iterator](): Iterator<Row> {
    return this.#run()[Symbol.iterator]();
  }

  /** Keep the rows the predicate accepts (SQL `WHERE`). A type guard narrows the row type. Streams. */
  where<Narrow extends Row>(predicate: (row: Row) => row is Narrow): Query<Narrow>;
  where(predicate: (row: Row) => unknown): Query<Row>;
  where(predicate: (row: Row) => unknown): Query<Row> {
    return new Query(() => filtered(this, predicate));
  }

  /**
   * Keep the rows whose columns are all neither `null` nor `undefined` (SQL `WHERE c IS NOT
   * NULL`), and narrow those columns' types to exclude both. Other falsy values, `""` and `0`,
   * stay. Streams.
   */
  notNull<K extends keyof Row>(
    column: K,
    ...columns: K[]
  ): Query<Merge<Row, { [P in K]-?: NonNullable<Row[P]> }>>;
  notNull(column: keyof Row, ...columns: (keyof Row)[]): Query<Row> {
    const names = [column, ...columns];
    return new Query(() => filtered(this, (row) => names.every((name) => row[name] != null)));
  }

  /**
   * Map every row to a new value (SQL `SELECT`). Accepts a projection function, a column or dotted
   * path, or an object mapping output column names to paths. Streams.
   */
  select<Out>(project: (row: Row) => Out): Query<Out>;
  select<T, P extends Path<T>>(this: Query<T>, path: P): Query<PathValue<T, P>>;
  select<T, const M extends PathMap<T>>(this: Query<T>, columns: M): Query<Projected<T, M>>;
  select(
    project: ((row: Row) => unknown) | PropertyKey | Readonly<Record<string, PropertyKey>>,
  ): Query<unknown> {
    const fn =
      typeof project === "object" && project !== null
        ? projector<Row>(project)
        : reader<Row>(project);
    return new Query(() => mapped(this, fn));
  }

  /**
   * Pair every row with each matching row of a named source `{ alias: iterable }` (SQL `INNER
   * JOIN`). The other row goes into one new column named by the alias, which must not already be a
   * column; columns are never merged flat. Rows without a match are dropped; a row with several
   * matches comes once per match, in source order.
   *
   * Two key selectors run as a hash join: the source is indexed once per run, then each row costs
   * one lookup. The key types of the two sides must be comparable: one assignable to the other,
   * tuples part by part. One predicate of both rows runs as a nested loop instead, calling it for
   * every pair of rows; it must declare both parameters, so that one key selector whose partner is
   * missing is an error rather than a predicate that accepts every pair.
   *
   * Keys compare structurally: primitives by SameValueZero and never across types (`1`, `"1"` and
   * `1n` differ, as do `null`, `undefined` and `"null"`); arrays and plain objects by their
   * elements and properties, recursively, plain objects in any property order; dates by time; any
   * other object by identity. A `null` key matches a `null` key and `undefined` matches
   * `undefined`, as any value matches itself: JavaScript semantics, not SQL `NULL`.
   *
   * Streams the rows of the query and reads the source once per run, at the first row. Rows must
   * be objects; give other values a name first with `from({ alias: source })`.
   */
  join<S extends Sources, const K, const R>(
    this: Query<object>,
    sources: S & NewAlias<S, Row>,
    leftKey: (row: Row) => K,
    rightKey: OtherKey<ElementOf<S[keyof S]>, K, R> & OneAlias<S>,
  ): Query<Simplify<Row & Joined<S>>>;
  join<S extends Sources, F extends (row: Row, other: ElementOf<S[keyof S]>) => unknown>(
    this: Query<object>,
    sources: S & NewAlias<S, Row>,
    on: F & OneAlias<S> & BothRows<F>,
  ): Query<Simplify<Row & Joined<S>>>;
  join<T extends object, S extends Sources>(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    on: KeyColumns<T, ElementOf<S[keyof S]>> & OneAlias<S>,
  ): Query<Simplify<T & Joined<S>>>;
  join(sources: Sources, ...args: JoinArgs<Row, unknown>): Query<unknown> {
    return this.#joined(sources, args, "inner");
  }

  /**
   * Like {@link Query.join}, but a row without a match stays, with `null` under the alias (SQL
   * `LEFT JOIN`).
   */
  leftJoin<S extends Sources, const K, const R>(
    this: Query<object>,
    sources: S & NewAlias<S, Row>,
    leftKey: (row: Row) => K,
    rightKey: OtherKey<ElementOf<S[keyof S]>, K, R> & OneAlias<S>,
  ): Query<Simplify<Row & Nullable<Joined<S>>>>;
  leftJoin<S extends Sources, F extends (row: Row, other: ElementOf<S[keyof S]>) => unknown>(
    this: Query<object>,
    sources: S & NewAlias<S, Row>,
    on: F & OneAlias<S> & BothRows<F>,
  ): Query<Simplify<Row & Nullable<Joined<S>>>>;
  leftJoin<T extends object, S extends Sources>(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    on: KeyColumns<T, ElementOf<S[keyof S]>> & OneAlias<S>,
  ): Query<Simplify<T & Nullable<Joined<S>>>>;
  leftJoin(sources: Sources, ...args: JoinArgs<Row, unknown>): Query<unknown> {
    return this.#joined(sources, args, "left");
  }

  /**
   * Like {@link Query.join}, but every row stays exactly once and gets the array of its matches
   * under the alias, in source order, empty when there are none. Each row gets an array of its own.
   * With `{ select }` the array holds the value it selects from each match instead.
   */
  joinMany<
    T extends object,
    S extends Sources,
    const K,
    const R,
    V = ElementOf<S[keyof S]>,
    P = never,
  >(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    leftKey: (row: T) => K,
    rightKey: OtherKey<ElementOf<S[keyof S]>, K, R> & OneAlias<S>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P>[]>>>;
  joinMany<
    T extends object,
    S extends Sources,
    F extends (row: T, other: ElementOf<S[keyof S]>) => unknown,
    V = ElementOf<S[keyof S]>,
    P = never,
  >(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    on: F & OneAlias<S> & BothRows<F>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P>[]>>>;
  joinMany<T extends object, S extends Sources, V = ElementOf<S[keyof S]>, P = never>(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    on: KeyColumns<T, ElementOf<S[keyof S]>> & OneAlias<S>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P>[]>>>;
  joinMany(sources: Sources, ...args: JoinArgs<Row, unknown>): Query<unknown> {
    return this.#joined(sources, args, "many");
  }

  /**
   * Like {@link Query.join}, but every row comes exactly once, with its match under the alias when
   * it has exactly one, and `null` when it has none or several. Unlike {@link Query.leftJoin}, a
   * duplicated key never multiplies a row. Never throws; {@link Query.joinOneUnsafe} throws instead
   * of giving `null`. With `{ select }` the column holds the value it selects from the match.
   */
  joinOne<
    T extends object,
    S extends Sources,
    const K,
    const R,
    V = ElementOf<S[keyof S]>,
    P = never,
  >(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    leftKey: (row: T) => K,
    rightKey: OtherKey<ElementOf<S[keyof S]>, K, R> & OneAlias<S>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P> | null>>>;
  joinOne<
    T extends object,
    S extends Sources,
    F extends (row: T, other: ElementOf<S[keyof S]>) => unknown,
    V = ElementOf<S[keyof S]>,
    P = never,
  >(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    on: F & OneAlias<S> & BothRows<F>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P> | null>>>;
  joinOne<T extends object, S extends Sources, V = ElementOf<S[keyof S]>, P = never>(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    on: KeyColumns<T, ElementOf<S[keyof S]>> & OneAlias<S>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P> | null>>>;
  joinOne(sources: Sources, ...args: JoinArgs<Row, unknown>): Query<unknown> {
    return this.#joined(sources, args, "one");
  }

  /**
   * Like {@link Query.joinOne}, but every row must have exactly one match: a row with none or
   * several throws a `RangeError` naming the alias and the key when the query reaches it, and the
   * match is typed without `null`. Use it where a lookup asserted the match, `index.get(key)!`, so
   * that missing or duplicated data still fails loudly instead of dropping or multiplying rows.
   */
  joinOneUnsafe<
    T extends object,
    S extends Sources,
    const K,
    const R,
    V = ElementOf<S[keyof S]>,
    P = never,
  >(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    leftKey: (row: T) => K,
    rightKey: OtherKey<ElementOf<S[keyof S]>, K, R> & OneAlias<S>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P>>>>;
  joinOneUnsafe<
    T extends object,
    S extends Sources,
    F extends (row: T, other: ElementOf<S[keyof S]>) => unknown,
    V = ElementOf<S[keyof S]>,
    P = never,
  >(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    on: F & OneAlias<S> & BothRows<F>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P>>>>;
  joinOneUnsafe<T extends object, S extends Sources, V = ElementOf<S[keyof S]>, P = never>(
    this: Query<T>,
    sources: S & NewAlias<S, T>,
    on: KeyColumns<T, ElementOf<S[keyof S]>> & OneAlias<S>,
    options?: JoinOptions<ElementOf<S[keyof S]>, V, P>,
  ): Query<Simplify<T & Aliased<S, Selected<ElementOf<S[keyof S]>, V, P>>>>;
  joinOneUnsafe(sources: Sources, ...args: JoinArgs<Row, unknown>): Query<unknown> {
    return this.#joined(sources, args, "oneUnsafe");
  }

  /**
   * Keep the rows that have a match in the source (SQL `WHERE EXISTS`), unchanged and once each.
   * The source needs no alias, and rows need not be objects. Matching works as in
   * {@link Query.join}; a predicate stops at the first match.
   */
  semiJoin<U, const K, const R>(
    source: Iterable<U>,
    leftKey: (row: Row) => K,
    rightKey: OtherKey<U, K, R>,
  ): Query<Row>;
  semiJoin<U, F extends (row: Row, other: U) => unknown>(
    source: Iterable<U>,
    on: F & BothRows<F>,
  ): Query<Row>;
  semiJoin<T, I extends Iterable<unknown>>(
    this: Query<T>,
    source: I,
    on: KeyColumns<T, ElementOf<I>>,
  ): Query<T>;
  semiJoin(source: Iterable<unknown>, ...on: On<Row, unknown>): Query<Row> {
    const condition = conditionOf(on);
    return new Query(() => semiJoined(this, source, condition, true));
  }

  /**
   * Keep the rows that have no match in the source (SQL `WHERE NOT EXISTS`), unchanged. The source
   * needs no alias, and rows need not be objects. Matching works as in {@link Query.join}; a
   * predicate stops at the first match.
   */
  antiJoin<U, const K, const R>(
    source: Iterable<U>,
    leftKey: (row: Row) => K,
    rightKey: OtherKey<U, K, R>,
  ): Query<Row>;
  antiJoin<U, F extends (row: Row, other: U) => unknown>(
    source: Iterable<U>,
    on: F & BothRows<F>,
  ): Query<Row>;
  antiJoin<T, I extends Iterable<unknown>>(
    this: Query<T>,
    source: I,
    on: KeyColumns<T, ElementOf<I>>,
  ): Query<T>;
  antiJoin(source: Iterable<unknown>, ...on: On<Row, unknown>): Query<Row> {
    const condition = conditionOf(on);
    return new Query(() => semiJoined(this, source, condition, false));
  }

  /**
   * Pair every row with every element of a named source (SQL `CROSS JOIN`), under the alias as in
   * {@link Query.join}. The source may be a function of the row, as in `CROSS JOIN LATERAL`: each
   * row is paired with the elements of the iterable it gives that row, and a row given an empty one
   * is dropped. Streams; a plain source is read once per run.
   */
  crossJoin<
    S extends Readonly<Record<string, Iterable<unknown> | ((row: Row) => Iterable<unknown>)>>,
  >(
    this: Query<object>,
    sources: S & OneAlias<S> & NewAlias<S, Row>,
  ): Query<Simplify<Row & Joined<S>>>;
  crossJoin(
    sources: Readonly<Record<string, Iterable<unknown> | ((row: Row) => Iterable<unknown>)>>,
  ): Query<unknown> {
    const [alias, source] = single(sources);
    return new Query(() => crossJoined(this, alias, source));
  }

  /**
   * Pair every row with the element of a named source at the same position (SQL `WITH
   * ORDINALITY` joined on the ordinal), under the alias as in {@link Query.join}. Every row stays,
   * with `null` under the alias once the source has run out; the source's elements past the last
   * row are ignored. Add `notNull(alias)` to stop at the shorter side. Never throws;
   * {@link Query.zipUnsafe} throws on sides of different lengths. Streams both sides together,
   * reading the source once per run and no further than the rows need.
   */
  zip<S extends Sources>(
    this: Query<object>,
    sources: S & OneAlias<S> & NewAlias<S, Row>,
  ): Query<Simplify<Row & Nullable<Joined<S>>>>;
  zip(sources: Sources): Query<unknown> {
    return this.#zipped(sources, "pad");
  }

  /**
   * Like {@link Query.zip}, but the two sides must have the same length: a source that runs out
   * early, or has elements left over, throws a `RangeError` when the query reaches the difference,
   * and the element is typed without `null`.
   */
  zipUnsafe<S extends Sources>(
    this: Query<object>,
    sources: S & OneAlias<S> & NewAlias<S, Row>,
  ): Query<Simplify<Row & Joined<S>>>;
  zipUnsafe(sources: Sources): Query<unknown> {
    return this.#zipped(sources, "unsafe");
  }

  #zipped(sources: Sources, mode: ZipMode): Query<unknown> {
    const [alias, right] = single(sources);
    return new Query(() => zipped(this, alias, right, mode));
  }

  #joined(sources: Sources, args: JoinArgs<Row, unknown>, mode: JoinMode): Query<unknown> {
    const [alias, right] = single(sources);
    const { on, select } = splitOptions(args);
    const condition = conditionOf(on);
    return new Query(() => joined(this, alias, right, condition, mode, select));
  }

  /**
   * Group the rows (SQL `GROUP BY`) by one or more of their columns, by an object mapping output
   * column names to paths, or by an object a function gives each row, whose properties become the
   * group's columns. Keys compare structurally, as in {@link Query.join}. Fold the groups with
   * {@link Grouped.agg}.
   */
  groupBy<K extends keyof Row>(column: K, ...columns: K[]): Grouped<Row, Pick<Row, K>>;
  groupBy<T, const M extends PathMap<T>>(this: Query<T>, columns: M): Grouped<T, Projected<T, M>>;
  groupBy<K extends object>(key: (row: Row) => K): Grouped<Row, K>;
  groupBy(
    head: PropertyKey | Readonly<Record<string, PropertyKey>> | ((row: Row) => object),
    ...columns: PropertyKey[]
  ): Grouped<Row, object> {
    if (typeof head === "function") return new Grouped(this, head, (key) => key as object);
    if (typeof head === "object" && head !== null) {
      const entries = Object.entries(head).map(
        ([name, path]) => [name, reader<Row>(path)] as const,
      );
      if (entries.length === 0)
        return new Grouped(
          this,
          () => undefined,
          () => ({}),
        );
      if (entries.length === 1) {
        const [name, read] = entries[0]!;
        return new Grouped(this, read, (value) => ({ [name]: value }));
      }
      return new Grouped(
        this,
        (row) => entries.map(([, read]) => read(row)),
        (values) =>
          Object.fromEntries(entries.map(([name], i) => [name, (values as unknown[])[i]])),
      );
    }
    // Rows are grouped by the column values themselves, which compare faster than an object of
    // them; the group's columns are built once per group.
    const names = [head, ...columns] as (keyof Row)[];
    const [only] = names;
    if (names.length === 1 && only !== undefined)
      return new Grouped(
        this,
        (row) => row[only],
        (value) => ({ [only]: value }),
      );
    return new Grouped(
      this,
      (row) => names.map((name) => row[name]),
      (values) => Object.fromEntries(names.map((name, i) => [name, (values as unknown[])[i]])),
    );
  }

  /**
   * Fold all rows into one value (SQL aggregates without `GROUP BY`). The spec is an aggregate or
   * an object of them, nested to any depth; the result has the spec's shape. Runs the query once;
   * over no rows every aggregate gives its empty value (`count` 0, `avg` null, …).
   */
  agg<Out>(spec: Spec<Row, Out>): Out {
    const { init, step, done } = compile(spec);
    let state = init();
    for (const row of this) state = step(state, row);
    return done(state);
  }

  /**
   * Add columns computed over the window of each row (SQL window functions, `OVER (…)`): the rows
   * of its partition, in `over.orderBy` order. A column is a window function (`rowNumber`, `rank`,
   * `lag`, …), computed from the row's place in its partition, or an aggregate or spec, folded over
   * the row's frame (see {@link Over.frame}). The columns are merged flat into the row, replacing
   * columns of the same names; later windows see them. Rows are neither dropped nor reordered.
   *
   * Reads all rows first on every run. A whole-partition aggregate is folded once per partition
   * and its value shared by the partition's rows. Rows must be objects.
   */
  window<T extends object, Out extends object>(
    this: Query<T>,
    over: Over<T>,
    columns: WindowColumns<T, Out> & SomeColumns<Out>,
  ): Query<Merge<T, Out>>;
  /** Without `over`, the window is every row in input order, with the frame of the whole query. */
  window<T extends object, Out extends object>(
    this: Query<T>,
    columns: WindowColumns<T, Out> & SomeColumns<Out>,
  ): Query<Merge<T, Out>>;
  window(
    ...args: [WindowColumns<Row, object>] | [RawOver<Row>, WindowColumns<Row, object>]
  ): Query<unknown> {
    const [over, columns] = args.length === 1 ? [{}, args[0]] : args;
    assertColumns(columns);
    if (over.frame !== undefined) checkFrame(over.frame);
    // Checks the sort keys now rather than when the query runs.
    if (over.orderBy !== undefined) comparator([over.orderBy].flat());
    return new Query(() => windowed(this, over, columns));
  }

  /**
   * Sort the rows by the keys in turn (SQL `ORDER BY`), each `asc(key)` or `desc(key)` with a
   * column name or a selector; a bare key, which has no direction, throws a `TypeError`. The sort
   * is stable. Strings compare by UTF-16 code unit (as `<`
   * does, not by locale), numbers and bigints numerically, dates by time, `false` before `true`.
   * `null` and `undefined` sort last in both directions. Materialises the rows on every run.
   */
  orderBy(key: OrderKey<Row>, ...keys: OrderKey<Row>[]): Query<Row> {
    const compare = comparator([key, ...keys]);
    return new Query(() => [...this].sort(compare));
  }

  /**
   * Drop rows equal to an earlier row (SQL `DISTINCT`), keeping the first of each in input order.
   * Rows compare structurally, like join keys. Streams, but remembers every distinct row of a run.
   *
   * Given one or more column names, or a function that gives each row a key, it compares the keys
   * instead and keeps the first whole row of each key (Postgres `DISTINCT ON`). After an `orderBy`
   * that is the best row of each key: `orderBy(desc((r) => r.score)).distinct("team")`.
   */
  distinct(): Query<Row>;
  distinct<T, P extends Path<T>>(this: Query<T>, column: P, ...columns: P[]): Query<T>;
  distinct(key: (row: Row) => unknown): Query<Row>;
  distinct(head?: PropertyKey | ((row: Row) => unknown), ...columns: PropertyKey[]): Query<Row> {
    return new Query(() => unique(this, keyOf(head, columns)));
  }

  /**
   * Keep the rows whose value is the greatest of their group, every row of a tie (a filter on
   * SQL's `RANK() = 1`). The value is a column, a dotted path, or a function of the row; values
   * compare as `orderBy` compares them, and rows whose value is `null` or `undefined` are dropped,
   * as `max` skips them. Without `per` the whole query is one group; `per` takes a column or path,
   * several, or a function of the row, and groups compare structurally, as in {@link Query.groupBy}.
   * Rows stay unchanged and in input order; chain {@link Query.whereMin} to break ties. Reads all
   * rows first on every run.
   */
  whereMax<T>(this: Query<T>, value: (row: T) => Orderable, options?: Per<T>): Query<T>;
  whereMax<T, P extends PathTo<T, Orderable>>(
    this: Query<T>,
    column: P,
    options?: Per<T>,
  ): Query<T>;
  whereMax(
    value: PropertyKey | ((row: Row) => Orderable),
    options?: { readonly per?: PropertyKey | readonly PropertyKey[] | ((row: Row) => unknown) },
  ): Query<Row> {
    return this.#extremes(value, options, (order) => order > 0);
  }

  /** Like {@link Query.whereMax}, but keeps the rows whose value is the least of their group. */
  whereMin<T>(this: Query<T>, value: (row: T) => Orderable, options?: Per<T>): Query<T>;
  whereMin<T, P extends PathTo<T, Orderable>>(
    this: Query<T>,
    column: P,
    options?: Per<T>,
  ): Query<T>;
  whereMin(
    value: PropertyKey | ((row: Row) => Orderable),
    options?: { readonly per?: PropertyKey | readonly PropertyKey[] | ((row: Row) => unknown) },
  ): Query<Row> {
    return this.#extremes(value, options, (order) => order < 0);
  }

  #extremes(
    value: PropertyKey | ((row: Row) => Orderable),
    options:
      | { readonly per?: PropertyKey | readonly PropertyKey[] | ((row: Row) => unknown) }
      | undefined,
    better: (order: number) => boolean,
  ): Query<Row> {
    const read = reader<Row>(value);
    const group = groupOf(options?.per);
    return new Query(() => extremes(this, read as (row: Row) => Orderable, group, better));
  }

  /**
   * Keep at most the first `count` rows (SQL `LIMIT`). Streams and stops pulling from upstream as
   * soon as it has them, so it bounds the work of everything before it that streams.
   */
  limit(count: number): Query<Row> {
    assertCount("limit", count);
    return new Query(() => taken(this, count));
  }

  /** Skip the first `count` rows (SQL `OFFSET`). Streams. */
  offset(count: number): Query<Row> {
    assertCount("offset", count);
    return new Query(() => skipped(this, count));
  }

  /**
   * Apply a user-defined operator without leaving the chain: `pipe(op)` is `op(query)`. An
   * operator written as a generic function of `Query<T>` gets the row type for its own lambdas.
   */
  pipe<Out>(operator: (query: Query<Row>) => Out): Out {
    return operator(this);
  }

  /** The first row, or `null` when the query has no rows. Pulls only that one row. */
  first(): Row | null {
    for (const row of this) return row;
    return null;
  }

  /**
   * The first row; a query without rows throws a `RangeError`, where {@link Query.first} gives
   * `null`. Pulls only that one row.
   */
  firstUnsafe(): Row {
    for (const row of this) return row;
    throw new RangeError("firstUnsafe: the query has no rows");
  }

  /** Run the query and collect its rows into a new array. */
  toArray(): Row[] {
    return [...this];
  }

  /**
   * Run the query into a `Map` from a key to the row, or to a value of the row. Key and value may
   * each be a selector function or a column/dotted path. On a duplicate key the last row wins. Keys
   * are compared as `Map` compares them, by SameValueZero, so an array key matches only itself: use
   * {@link Query.toIndex} for a composite key.
   */
  toMap<K>(key: (row: Row) => K): Map<K, Row>;
  toMap<T, P extends Path<T>>(this: Query<T>, key: P): Map<PathValue<T, P>, T>;
  toMap<K, V>(key: (row: Row) => K, value: (row: Row) => V): Map<K, V>;
  toMap<T, K, Q extends Path<T>>(
    this: Query<T>,
    key: (row: T) => K,
    value: Q,
  ): Map<K, PathValue<T, Q>>;
  toMap<T, P extends Path<T>, V>(
    this: Query<T>,
    key: P,
    value: (row: T) => V,
  ): Map<PathValue<T, P>, V>;
  toMap<T, P extends Path<T>, Q extends Path<T>>(
    this: Query<T>,
    key: P,
    value: Q,
  ): Map<PathValue<T, P>, PathValue<T, Q>>;
  toMap(
    key: PropertyKey | ((row: Row) => unknown),
    value: PropertyKey | ((row: Row) => unknown) = identity,
  ): Map<unknown, unknown> {
    const readKey = reader<Row>(key);
    const readValue = reader<Row>(value);
    const map = new Map<unknown, unknown>();
    for (const row of this) map.set(readKey(row), readValue(row));
    return map;
  }

  /**
   * Run the query into an {@link Index} from a key to the row, or to a value of the row, whose keys
   * compare structurally, as join keys do: `toIndex((r) => [r.a, r.b])` is looked up with
   * `index.get([a, b])`, which gives `null` for a key no row had. Key and value may each be a
   * selector function or a column/dotted path. On a duplicate key the last row wins. For lookups
   * outside a query; inside one, join the rows instead.
   */
  toIndex<const K>(key: (row: Row) => K): Index<K, Row>;
  toIndex<T, P extends Path<T>>(this: Query<T>, key: P): Index<PathValue<T, P>, T>;
  toIndex<const K, V>(key: (row: Row) => K, value: (row: Row) => V): Index<K, V>;
  toIndex<T, const K, Q extends Path<T>>(
    this: Query<T>,
    key: (row: T) => K,
    value: Q,
  ): Index<K, PathValue<T, Q>>;
  toIndex<T, P extends Path<T>, V>(
    this: Query<T>,
    key: P,
    value: (row: T) => V,
  ): Index<PathValue<T, P>, V>;
  toIndex<T, P extends Path<T>, Q extends Path<T>>(
    this: Query<T>,
    key: P,
    value: Q,
  ): Index<PathValue<T, P>, PathValue<T, Q>>;
  toIndex(
    key: PropertyKey | ((row: Row) => unknown),
    value: PropertyKey | ((row: Row) => unknown) = identity,
  ): Index<unknown, unknown> {
    const readKey = reader<Row>(key);
    const readValue = reader<Row>(value);
    return new Index(mapped(this, (row) => [readKey(row), readValue(row)] as const));
  }

  /**
   * Run the query into a plain object from a key to the row, or to a value of the row. Key and
   * value may each be a selector function or a column/dotted path. On a duplicate key the last row
   * wins. Keys of a finite union come out optional, since a key no row produced is absent.
   */
  toRecord<K extends PropertyKey>(key: (row: Row) => K): RecordOf<K, Row>;
  toRecord<T, P extends PathTo<T, PropertyKey>>(
    this: Query<T>,
    key: P,
  ): RecordOf<PathValue<T, P> & PropertyKey, T>;
  toRecord<K extends PropertyKey, V>(key: (row: Row) => K, value: (row: Row) => V): RecordOf<K, V>;
  toRecord<T, K extends PropertyKey, Q extends Path<T>>(
    this: Query<T>,
    key: (row: T) => K,
    value: Q,
  ): RecordOf<K, PathValue<T, Q>>;
  toRecord<T, P extends PathTo<T, PropertyKey>, V>(
    this: Query<T>,
    key: P,
    value: (row: T) => V,
  ): RecordOf<PathValue<T, P> & PropertyKey, V>;
  toRecord<T, P extends PathTo<T, PropertyKey>, Q extends Path<T>>(
    this: Query<T>,
    key: P,
    value: Q,
  ): RecordOf<PathValue<T, P> & PropertyKey, PathValue<T, Q>>;
  toRecord(
    key: PropertyKey | ((row: Row) => PropertyKey),
    value: PropertyKey | ((row: Row) => unknown) = identity,
  ): Record<PropertyKey, unknown> {
    const readKey = reader<Row>(key) as (row: Row) => PropertyKey;
    const readValue = reader<Row>(value);
    return Object.fromEntries(mapped(this, (row) => [readKey(row), readValue(row)] as const));
  }
}

function* filtered<Row>(rows: Iterable<Row>, predicate: (row: Row) => unknown): Generator<Row> {
  for (const row of rows) if (predicate(row)) yield row;
}

function* mapped<Row, Out>(rows: Iterable<Row>, project: (row: Row) => Out): Generator<Out> {
  for (const row of rows) yield project(row);
}

function assertCount(operator: string, count: number): void {
  if (!(count >= 0 && (Number.isInteger(count) || count === Infinity)))
    throw new RangeError(`${operator} needs a non-negative integer or Infinity, got ${count}`);
}

function* taken<Row>(rows: Iterable<Row>, count: number): Generator<Row> {
  if (count === 0) return;
  let left = count;
  for (const row of rows) {
    yield row;
    if (--left === 0) return;
  }
}

function* skipped<Row>(rows: Iterable<Row>, count: number): Generator<Row> {
  let left = count;
  for (const row of rows) {
    if (left > 0) left--;
    else yield row;
  }
}

const identity = <T>(value: T): T => value;

/** Throws unless the columns of `window` or `groupBy().agg` are an object with some columns. */
function assertColumns(columns: object): void {
  if (
    columns instanceof Aggregate ||
    columns instanceof WindowFunction ||
    Object.keys(columns).length === 0
  )
    throw new TypeError(
      "Pass an object with one column per aggregate or window function, such as { n: count() }",
    );
}

/** The key `distinct` compares a row by: the row itself, a function's key, or column/path values. */
function keyOf<Row>(
  head: PropertyKey | ((row: Row) => unknown) | undefined,
  columns: readonly PropertyKey[],
): (row: Row) => unknown {
  if (head === undefined) return identity;
  if (typeof head === "function") return head;
  if (columns.length === 0) return reader<Row>(head);
  const reads = [head, ...columns].map((path) => reader<Row>(path));
  return (row) => reads.map((read) => read(row));
}

/** The group of a row for `whereMax` and `whereMin`: one for all rows without `per`. */
function groupOf<Row>(
  per: PropertyKey | readonly PropertyKey[] | ((row: Row) => unknown) | undefined,
): (row: Row) => unknown {
  if (per === undefined) return () => undefined;
  if (typeof per === "function") return per;
  const [head, ...columns] = typeof per === "object" ? per : [per];
  return head === undefined ? () => undefined : keyOf(head, columns);
}

/** The rows whose value is the best of their group, in input order. */
function* extremes<Row>(
  rows: Iterable<Row>,
  value: (row: Row) => Orderable,
  group: (row: Row) => unknown,
  better: (order: number) => boolean,
): Generator<Row> {
  const candidates: { row: Row; value: Present; best: { value: Present } }[] = [];
  const bests = new KeyMap<{ value: Present }>();
  for (const row of rows) {
    const v = value(row);
    if (v == null) continue;
    const key = group(row);
    let best = bests.get(key);
    if (best === undefined) bests.set(key, (best = { value: v }));
    else if (better(compare(v, best.value))) best.value = v;
    candidates.push({ row, value: v, best });
  }
  for (const candidate of candidates)
    if (compare(candidate.value, candidate.best.value) === 0) yield candidate.row;
}

function* unique<Row>(rows: Iterable<Row>, key: (row: Row) => unknown): Generator<Row> {
  const seen = new KeyMap<true>();
  for (const row of rows) {
    const k = key(row);
    if (seen.has(k)) continue;
    seen.set(k, true);
    yield row;
  }
}

/** Rows grouped by a key; fold them with {@link Grouped.agg}. */
export class Grouped<Row, Key> {
  /** Runs the rows into groups; takes the spec, not the row, to keep `Grouped` covariant. */
  readonly #groups: <Out>(spec: Spec<Row, Out>) => Iterable<readonly [object, Out]>;

  /**
   * @internal Use `Query.groupBy`. Rows with equal keys form a group; `columns` gives the columns
   * of a group from its key.
   */
  constructor(rows: Query<Row>, key: (row: Row) => unknown, columns: (key: unknown) => object) {
    this.#groups = (spec) =>
      mapped(rows.agg(byKey(key, spec)), ([k, out]) => [columns(k), out] as const);
  }

  /**
   * One row per group: the key's columns and one column per aggregate of the spec, an aggregate
   * winning over a key column of the same name. Groups come in order of first appearance; keys
   * compare structurally, as join keys do. No rows over no rows. Materialises the groups on every
   * run.
   */
  agg<Out extends object>(
    spec: { readonly [P in keyof Out]: Spec<Row, Out[P]> } & SomeColumns<Out>,
  ): Query<Merge<Key, Out>> {
    assertColumns(spec);
    return new Query(() =>
      mapped(
        this.#groups(spec as Spec<Row, Out>),
        ([key, out]) => ({ ...key, ...out }) as Merge<Key, Out>,
      ),
    );
  }
}
