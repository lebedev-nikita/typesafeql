import type { column } from "./brand.ts";
import { KeyMap } from "./keys.ts";
import { compare, comparator, type OrderKey, type Orderable } from "./order.ts";
import {
  reader,
  type Path,
  type PathRow,
  type PathTo,
  type PathValue,
  type RequiredPathRow,
} from "./path.ts";
import type { Merge } from "./types.ts";

/**
 * How to fold rows into a value, the contract of every aggregate:
 *
 * - `init` gives the state before any row; it is called once per group, partition or frame;
 * - `step` folds one row into the state and returns the new state; it may mutate the state it is
 *   given and return it;
 * - `done` gives the value of a state. It may be called many times, also between steps (a window
 *   reads a growing frame after every row), so it must return a value that later steps do not
 *   change: copy a mutable accumulator rather than returning it.
 */
export type AggregateDefinition<In, State, Out> = {
  readonly init: () => State;
  readonly step: (state: State, row: In) => State;
  readonly done: (state: State) => Out;
};

/** A definition whose state type is hidden. */
type Fold<In, Out> = AggregateDefinition<In, unknown, Out>;

let foldOf: <In, Out>(aggregate: Aggregate<In, Out>) => Fold<In, Out>;

/**
 * Folds rows of type `In` into a value of type `Out`, as an SQL aggregate function. Build one with
 * the functions of this module, or with {@link aggregate} for a custom one.
 */
export class Aggregate<In, Out> {
  declare readonly [column]: "aggregate";
  readonly #fold: Fold<In, Out>;

  static {
    foldOf = (aggregate) => aggregate.#fold;
  }

  /** @internal Use {@link aggregate}. */
  constructor(fold: Fold<In, Out>) {
    this.#fold = fold;
  }
}

/**
 * What to aggregate: an aggregate, or a plain object of specs nested to any depth, whose result is
 * an object of the same shape with each aggregate's result in its place.
 */
export type Spec<Row, Out> = Aggregate<Row, Out> | { readonly [P in keyof Out]: Spec<Row, Out[P]> };

/** The fold of a spec: an aggregate's own, or one that folds every part of an object. */
export function compile<Row, Out>(spec: Spec<Row, Out>): Fold<Row, Out> {
  if (spec instanceof Aggregate) return foldOf(spec);
  const parts = Object.entries(spec).map(
    ([name, part]) => [name, compile(part as Spec<Row, unknown>)] as const,
  );
  return {
    init: () => parts.map(([, part]) => part.init()),
    step: (states, row) => {
      const all = states as unknown[];
      for (let i = 0; i < parts.length; i++) all[i] = parts[i]![1].step(all[i], row);
      return all;
    },
    done: (states) =>
      Object.fromEntries(
        parts.map(([name, part], i) => [name, part.done((states as unknown[])[i])]),
      ) as Out,
  };
}

/**
 * Define a custom aggregate from its {@link AggregateDefinition}: `init`, `step` and `done`.
 * Follow its contract, in particular that `done` returns a value later steps do not change. The
 * state type stays hidden in the result.
 *
 * @example
 * // The product of the values; generic in the row, like the built-in aggregates.
 * const product = <Row>(value: (row: Row) => number) =>
 *   aggregate({ init: () => 1, step: (p: number, row: Row) => p * value(row), done: (p) => p });
 */
export function aggregate<In, State, Out>(
  definition: AggregateDefinition<In, State, Out>,
): Aggregate<In, Out> {
  return new Aggregate(definition as unknown as Fold<In, Out>);
}

/**
 * The number of rows (SQL `COUNT(*)`), or with a predicate the number of rows it accepts (SQL
 * `COUNT(*) FILTER (WHERE …)`). 0 over no rows.
 */
export function count(): Aggregate<unknown, number>;
export function count<Row = unknown>(predicate?: (row: Row) => unknown): Aggregate<Row, number>;
export function count<Row = unknown>(predicate?: (row: Row) => unknown): Aggregate<Row, number> {
  return aggregate({
    init: () => 0,
    step: (n: number, row: Row) => (predicate === undefined || predicate(row) ? n + 1 : n),
    done: (n) => n,
  });
}

/** A number that may be absent; aggregates over numbers skip the absent ones. */
type MaybeNumber = number | null | undefined;

/** A string that may be absent; `concat` skips the absent ones. */
type MaybeString = string | null | undefined;

/** The sum of the values, skipping `null` and `undefined` (SQL `SUM`). 0 over no rows. */
export function sum<Row>(value: (row: Row) => MaybeNumber): Aggregate<Row, number>;
export function sum<Row>(path: PathTo<NoInfer<Row>, MaybeNumber>): Aggregate<Row, number>;
export function sum<const P extends PropertyKey>(
  path: P,
): Aggregate<PathRow<P, MaybeNumber>, number>;
export function sum<Row>(value: PropertyKey | ((row: Row) => MaybeNumber)): Aggregate<Row, number> {
  const read = reader<Row>(value) as (row: Row) => MaybeNumber;
  return aggregate({
    init: () => 0,
    step: (total: number, row: Row) => total + (read(row) ?? 0),
    done: (total) => total,
  });
}

/** The mean of the values, skipping `null` and `undefined` (SQL `AVG`). `null` over no values. */
export function avg<Row>(value: (row: Row) => MaybeNumber): Aggregate<Row, number | null>;
export function avg<Row>(path: PathTo<NoInfer<Row>, MaybeNumber>): Aggregate<Row, number | null>;
export function avg<const P extends PropertyKey>(
  path: P,
): Aggregate<PathRow<P, MaybeNumber>, number | null>;
export function avg<Row>(
  value: PropertyKey | ((row: Row) => MaybeNumber),
): Aggregate<Row, number | null> {
  const read = reader<Row>(value) as (row: Row) => MaybeNumber;
  return aggregate({
    init: () => ({ total: 0, n: 0 }),
    step: (state: { total: number; n: number }, row: Row) => {
      const v = read(row);
      if (v != null) {
        state.total += v;
        state.n++;
      }
      return state;
    },
    done: ({ total, n }) => (n === 0 ? null : total / n),
  });
}

/** The value that wins `better` against all others, skipping `null` and `undefined`. */
function extreme<Row, V extends Orderable>(
  value: PropertyKey | ((row: Row) => V),
  better: (order: number) => boolean,
): Aggregate<Row, NonNullable<V> | null> {
  const read = reader<Row>(value) as (row: Row) => V;
  return aggregate({
    init: (): NonNullable<V> | null => null,
    step: (best, row: Row) => {
      const v = read(row);
      return v != null && (best === null || better(compare(v, best))) ? v : best;
    },
    done: (best) => best,
  });
}

/**
 * The least value, skipping `null` and `undefined` (SQL `MIN`); values compare as in `orderBy`.
 * `null` over no values; the first of equal least values.
 */
export function min<Row, V extends Orderable>(
  value: (row: Row) => V,
): Aggregate<Row, NonNullable<V> | null>;
export function min<Row, const P extends PathTo<NoInfer<Row>, Orderable>>(
  path: P,
): Aggregate<Row, NonNullable<PathValue<NoInfer<Row>, P>> | null>;
export function min<Row, V extends Orderable>(
  value: PropertyKey | ((row: Row) => V),
): Aggregate<Row, NonNullable<V> | null> {
  return extreme(value, (order) => order < 0);
}

/**
 * The greatest value, skipping `null` and `undefined` (SQL `MAX`); values compare as in
 * `orderBy`. `null` over no values; the first of equal greatest values.
 */
export function max<Row, V extends Orderable>(
  value: (row: Row) => V,
): Aggregate<Row, NonNullable<V> | null>;
export function max<Row, const P extends PathTo<NoInfer<Row>, Orderable>>(
  path: P,
): Aggregate<Row, NonNullable<PathValue<NoInfer<Row>, P>> | null>;
export function max<Row, V extends Orderable>(
  value: PropertyKey | ((row: Row) => V),
): Aggregate<Row, NonNullable<V> | null> {
  return extreme(value, (order) => order > 0);
}

/** No row seen yet; distinct from every row, `null` and `undefined` included. */
const none: unique symbol = Symbol("none");

/**
 * The first row (SQL `FIRST_VALUE` over a frame), or with sort keys the first row in that order,
 * as `orderBy` sorts: `first(asc(key))` the row of the least key, `first(desc(key))` the row of
 * the greatest (an argmin or argmax). Ties keep input order, so the earliest of equal rows wins.
 * `null` over no rows.
 */
export function first<Row>(...keys: OrderKey<NoInfer<Row>>[]): Aggregate<Row, Row | null>;
/** Outside a spec, the row type comes from the selectors of the keys. */
export function first<Row>(...keys: OrderKey<Row>[]): Aggregate<Row, Row | null>;
export function first<Row>(...keys: OrderKey<Row>[]): Aggregate<Row, Row | null> {
  const compare = comparator(keys);
  return pick((row, best) => compare(row, best) < 0);
}

/**
 * The last row (SQL `LAST_VALUE` over a frame), or with sort keys the last row in that order, as
 * `orderBy` sorts: the row of the greatest key. Ties keep input order, so the latest of equal rows
 * wins. `null` over no rows.
 */
export function last<Row>(...keys: OrderKey<NoInfer<Row>>[]): Aggregate<Row, Row | null>;
/** Outside a spec, the row type comes from the selectors of the keys. */
export function last<Row>(...keys: OrderKey<Row>[]): Aggregate<Row, Row | null>;
export function last<Row>(...keys: OrderKey<Row>[]): Aggregate<Row, Row | null> {
  const compare = comparator(keys);
  return pick((row, best) => compare(row, best) >= 0);
}

/** The row that replaces every earlier best it `beats`. */
function pick<Row>(beats: (row: Row, best: Row) => boolean): Aggregate<Row, Row | null> {
  return aggregate({
    init: (): Row | typeof none => none,
    step: (best, row: Row) => (best === none || beats(row, best) ? row : best),
    done: (best) => (best === none ? null : best),
  });
}

/**
 * The last value that is neither `null` nor `undefined` (SQL `LAST_VALUE(value) IGNORE NULLS`).
 * Over a frame open at the start, `[-Infinity, 0]`, it carries the last present value forward to
 * the rows that have none. `null` over no such value.
 */
export function lastValue<Row, V>(value: (row: Row) => V): Aggregate<Row, NonNullable<V> | null>;
export function lastValue<Row, const P extends Path<NoInfer<Row>>>(
  path: P,
): Aggregate<Row, NonNullable<PathValue<NoInfer<Row>, P>> | null>;
export function lastValue<Row, V>(
  value: PropertyKey | ((row: Row) => V),
): Aggregate<Row, NonNullable<V> | null> {
  const read = reader<Row>(value) as (row: Row) => V;
  return aggregate({
    init: (): NonNullable<V> | null => null,
    step: (seen, row: Row) => read(row) ?? seen,
    done: (seen) => seen,
  });
}

/**
 * The rows, or a value of each row, in order (SQL `ARRAY_AGG`). An empty array over no rows; every
 * result is a new array.
 */
export function array<Row>(): Aggregate<Row, Row[]>;
export function array<Row, V>(value: (row: Row) => V): Aggregate<Row, V[]>;
export function array<Row, const P extends Path<NoInfer<Row>>>(
  path: P,
): Aggregate<Row, PathValue<NoInfer<Row>, P>[]>;
export function array<Row>(
  value?: PropertyKey | ((row: Row) => unknown),
): Aggregate<Row, unknown[]> {
  const read = value === undefined ? undefined : reader<Row>(value);
  return aggregate({
    init: (): unknown[] => [],
    step: (values, row: Row) => {
      values.push(read === undefined ? row : read(row));
      return values;
    },
    // A copy, so that later steps of a growing frame do not change a result already handed out.
    done: (values) => values.slice(),
  });
}

/**
 * The strings of the rows joined in order with a separator, `""` by default, skipping `null` and
 * `undefined` (SQL `STRING_AGG`). `""` over no values.
 */
export function concat<Row>(
  value: (row: Row) => MaybeString,
  separator?: string,
): Aggregate<Row, string>;
export function concat<Row>(
  path: PathTo<NoInfer<Row>, MaybeString>,
  separator?: string,
): Aggregate<Row, string>;
export function concat<const P extends PropertyKey>(
  path: P,
  separator?: string,
): Aggregate<PathRow<P, MaybeString>, string>;
export function concat<Row>(
  value: PropertyKey | ((row: Row) => MaybeString),
  separator = "",
): Aggregate<Row, string> {
  const read = reader<Row>(value) as (row: Row) => MaybeString;
  return aggregate({
    init: (): string | null => null,
    step: (text, row: Row) => {
      const v = read(row);
      return v == null ? text : text === null ? v : text + separator + v;
    },
    done: (text) => text ?? "",
  });
}

/** Whether the predicate accepts every row (SQL `BOOL_AND`). `true` over no rows. */
export function every<Row>(predicate: (row: Row) => unknown): Aggregate<Row, boolean> {
  return aggregate({
    init: () => true,
    step: (all: boolean, row: Row) => all && Boolean(predicate(row)),
    done: (all) => all,
  });
}

/** Whether the predicate accepts some row (SQL `BOOL_OR`). `false` over no rows. */
export function some<Row>(predicate: (row: Row) => unknown): Aggregate<Row, boolean> {
  return aggregate({
    init: () => false,
    step: (found: boolean, row: Row) => found || Boolean(predicate(row)),
    done: (found) => found,
  });
}

/**
 * Feed an aggregate or a spec only the rows the predicate accepts (SQL `FILTER (WHERE …)`). It
 * wraps rather than chains, so that the predicate gets the row type from the surrounding spec.
 */
export function filter<Row, Out>(
  predicate: (row: Row) => unknown,
  spec: Spec<NoInfer<Row>, Out>,
): Aggregate<Row, Out>;
/** Outside a spec, the row type comes from the wrapped spec. */
export function filter<Row, Out>(
  predicate: (row: Row) => unknown,
  spec: Spec<Row, Out>,
): Aggregate<Row, Out>;
export function filter<Row, Out>(
  predicate: (row: Row) => unknown,
  spec: Spec<Row, Out>,
): Aggregate<Row, Out> {
  const { init, step, done } = compile(spec);
  return aggregate({
    init,
    step: (state, row: Row) => (predicate(row) ? step(state, row) : state),
    done,
  });
}

/** Narrows `columns` of `Row` to exclude `null` and `undefined`, distributing over unions. */
type NotNull<Row, K extends PropertyKey> = Row extends unknown
  ? Merge<Row, { [P in K & keyof Row]-?: NonNullable<Row[P]> }>
  : never;

/**
 * Feed an aggregate or a spec only the rows whose columns are all neither `null` nor `undefined`
 * (SQL `FILTER (WHERE c IS NOT NULL)`), narrowing those columns' types for the wrapped spec.
 * Other falsy values, `""`, `0` and `false`, stay.
 */
export function filterNotNull<Row, K extends keyof NoInfer<Row>, Out>(
  columns: K | readonly K[],
  spec: Spec<NoInfer<NotNull<Row, K>>, Out>,
): Aggregate<Row, Out> {
  const names = (Array.isArray(columns) ? columns : [columns]) as (keyof Row)[];
  const { init, step, done } = compile(spec as unknown as Spec<Row, Out>);
  return aggregate({
    init,
    step: (state, row: Row) =>
      names.every((name) => row[name] != null) ? step(state, row) : state,
    done,
  });
}

/**
 * Compute a value from the result of an aggregate or a spec, as an SQL expression over aggregates
 * (`SUM(x) / COUNT(*)`). `derive` is called on every result, as often as `done`.
 */
export function derive<Row, Out, Next>(
  spec: Spec<Row, Out>,
  compute: (result: Out) => Next,
): Aggregate<Row, Next> {
  const { init, step, done } = compile(spec);
  return aggregate({ init, step, done: (state) => compute(done(state)) });
}

/** A group of `byKey`: its first key and its state. */
type Group<K> = { readonly key: K; state: unknown };

/**
 * Group the rows by a key and fold each group with an aggregate or a spec: a nested `GROUP BY`
 * whose result is a `Map` from each key to its group's result, in order of first appearance. Keys
 * compare structurally, as join keys do, and each group keeps the first key it saw. An empty Map
 * over no rows.
 */
export function byKey<Row, K, Out>(
  key: (row: Row) => K,
  spec: Spec<NoInfer<Row>, Out>,
): Aggregate<Row, Map<K, Out>>;
/** Outside a spec, the row type comes from the wrapped spec. */
export function byKey<Row, K, Out>(
  key: (row: Row) => K,
  spec: Spec<Row, Out>,
): Aggregate<Row, Map<K, Out>>;
export function byKey<Row, const P extends Path<NoInfer<Row>>, Out>(
  key: P,
  spec: Spec<NoInfer<Row>, Out>,
): Aggregate<Row, Map<PathValue<NoInfer<Row>, P>, Out>>;
export function byKey<Row, K, Out>(
  key: PropertyKey | ((row: Row) => K),
  spec: Spec<Row, Out>,
): Aggregate<Row, Map<K, Out>> {
  const read = reader<Row>(key) as (row: Row) => K;
  const { init, step, done } = compile(spec);
  return aggregate({
    init: () => ({ index: new KeyMap<Group<K>>(), groups: [] as Group<K>[] }),
    step: (state, row: Row) => {
      const k = read(row);
      let group = state.index.get(k);
      if (group === undefined) {
        group = { key: k, state: init() };
        state.index.set(k, group);
        state.groups.push(group);
      }
      group.state = step(group.state, row);
      return state;
    },
    done: ({ groups }) => new Map(groups.map((group) => [group.key, done(group.state)])),
  });
}

/**
 * Group the rows by a key from a known domain and fold each group with an aggregate or a spec,
 * into a plain object with every key of the domain, in domain order. A key without rows still
 * gets the aggregate's empty result (`count` 0, `array` []). A row whose key is outside the
 * domain throws a `RangeError`, hence the `Unsafe`; for keys that may fall outside, use `byKey`.
 */
export function recordUnsafe<Row, const D extends PropertyKey, Out>(
  domain: readonly D[],
  key: (row: Row) => NoInfer<D>,
  spec: Spec<NoInfer<Row>, Out>,
): Aggregate<Row, Record<D, Out>>;
/** Outside a spec, the row type comes from the wrapped spec. */
export function recordUnsafe<Row, const D extends PropertyKey, Out>(
  domain: readonly D[],
  key: (row: Row) => NoInfer<D>,
  spec: Spec<Row, Out>,
): Aggregate<Row, Record<D, Out>>;
export function recordUnsafe<Row, const D extends PropertyKey, Out>(
  domain: readonly D[],
  key: PathTo<NoInfer<Row>, NoInfer<D>>,
  spec: Spec<NoInfer<Row>, Out>,
): Aggregate<Row, Record<D, Out>>;
/** Outside a spec, a key path with a row-independent spec requires the path on the row. */
export function recordUnsafe<const D extends PropertyKey, const P extends PropertyKey, Out>(
  domain: readonly D[],
  key: P,
  spec: Spec<unknown, Out>,
): Aggregate<RequiredPathRow<P, D>, Record<D, Out>>;
export function recordUnsafe<Row, const D extends PropertyKey, Out>(
  domain: readonly D[],
  key: PropertyKey | ((row: Row) => NoInfer<D>),
  spec: Spec<Row, Out>,
): Aggregate<Row, Record<D, Out>> {
  const read = reader<Row>(key) as (row: Row) => D;
  const { init, step, done } = compile(spec);
  return aggregate({
    init: () => new Map(domain.map((d) => [d, init()])),
    step: (cells, row: Row) => {
      const k = read(row);
      if (!cells.has(k))
        throw new RangeError(
          `recordUnsafe: the key ${show(k)} is not in the domain ${domain.map(show).join(", ")}`,
        );
      cells.set(k, step(cells.get(k), row));
      return cells;
    },
    done: (cells) =>
      Object.fromEntries(Array.from(cells, ([d, state]) => [d, done(state)])) as Record<D, Out>,
  });
}

const show = (key: PropertyKey): string =>
  typeof key === "string" ? JSON.stringify(key) : String(key);
