import { compile, type AggregateDefinition, type Spec } from "./aggregate.ts";
import { withColumns } from "./alias.ts";
import type { column } from "./brand.ts";
import { KeyMap } from "./keys.ts";
import { comparator, type OrderKey } from "./order.ts";
import { reader, type Path, type PathValue } from "./path.ts";

/** One partition of a window, as a window function sees it. */
export type WindowPartition<Row> = {
  /** The rows of the partition in window order. */
  readonly rows: readonly Row[];
  /** Whether the rows at two positions are equal in window order (peers, as SQL calls them). */
  readonly peers: (a: number, b: number) => boolean;
};

type Compute<Row, Out> = (partition: WindowPartition<Row>) => readonly Out[];

let computeOf: <Row, Out>(fn: WindowFunction<Row, Out>) => Compute<Row, Out>;

/**
 * A value for each row from its place in its partition, as an SQL window function. Build one with
 * the functions of this module, or with {@link windowFunction} for a custom one.
 */
export class WindowFunction<Row, Out> {
  declare readonly [column]: "window function";
  readonly #compute: Compute<Row, Out>;

  static {
    computeOf = (fn) => fn.#compute;
  }

  /** @internal Use {@link windowFunction}. */
  constructor(compute: Compute<Row, Out>) {
    this.#compute = compute;
  }
}

/**
 * Define a custom window function: `compute` gets a whole partition in window order and returns
 * one value per row, in the same order; another number of values throws. It runs once per
 * partition and is never called with an empty one.
 *
 * @example
 * // The share of each row's value in its partition's total.
 * const share = <Row>(value: (row: Row) => number) =>
 *   windowFunction<Row, number>(({ rows }) => {
 *     const total = rows.reduce((sum, row) => sum + value(row), 0);
 *     return rows.map((row) => value(row) / total);
 *   });
 */
export function windowFunction<Row, Out>(compute: Compute<Row, Out>): WindowFunction<Row, Out> {
  return new WindowFunction(compute);
}

/** The position of the row in its partition, from 1 (SQL `ROW_NUMBER`). Peers get distinct numbers. */
export function rowNumber(): WindowFunction<unknown, number> {
  return windowFunction(({ rows }) => rows.map((_, i) => i + 1));
}

/**
 * The rank of the row in its partition (SQL `RANK`): peers share a rank and the next rank skips
 * them, as in 1, 1, 3. Without `orderBy` every row is a peer and ranks 1.
 */
export function rank(): WindowFunction<unknown, number> {
  return windowFunction(({ rows, peers }) => {
    let current = 1;
    return rows.map((_, i) => (i > 0 && !peers(i - 1, i) ? (current = i + 1) : current));
  });
}

/**
 * The dense rank of the row in its partition (SQL `DENSE_RANK`): peers share a rank and the next
 * rank follows, as in 1, 1, 2. Without `orderBy` every row is a peer and ranks 1.
 */
export function denseRank(): WindowFunction<unknown, number> {
  return windowFunction(({ rows, peers }) => {
    let current = 1;
    return rows.map((_, i) => (i > 0 && !peers(i - 1, i) ? ++current : current));
  });
}

/**
 * A value of the row `offset` rows earlier in the partition (SQL `LAG`), `null` when there is
 * none. The value may be a selector function, column name or dotted path. The offset is an integer,
 * 1 by default; a negative one looks ahead.
 */
export function lag<Row, V>(value: (row: Row) => V, offset?: number): WindowFunction<Row, V | null>;
export function lag<Row, const P extends Path<NoInfer<Row>>>(
  path: P,
  offset?: number,
): WindowFunction<Row, PathValue<NoInfer<Row>, P> | null>;
export function lag<Row, V>(
  value: PropertyKey | ((row: Row) => V),
  offset = 1,
): WindowFunction<Row, V | null> {
  if (!Number.isInteger(offset)) throw new RangeError(`lag needs an integer offset, got ${offset}`);
  const read = reader<Row>(value) as (row: Row) => V;
  return windowFunction(({ rows }) =>
    rows.map((_, i) => {
      const at = i - offset;
      return at >= 0 && at < rows.length ? read(rows[at]!) : null;
    }),
  );
}

/**
 * A value of the row `offset` rows later in the partition (SQL `LEAD`), `null` when there is
 * none. The value may be a selector function, column name or dotted path. The offset is an integer,
 * 1 by default; a negative one looks back.
 */
export function lead<Row, V>(
  value: (row: Row) => V,
  offset?: number,
): WindowFunction<Row, V | null>;
export function lead<Row, const P extends Path<NoInfer<Row>>>(
  path: P,
  offset?: number,
): WindowFunction<Row, PathValue<NoInfer<Row>, P> | null>;
export function lead<Row, V>(
  value: PropertyKey | ((row: Row) => V),
  offset = 1,
): WindowFunction<Row, V | null> {
  if (!Number.isInteger(offset))
    throw new RangeError(`lead needs an integer offset, got ${offset}`);
  return lag(reader<Row>(value) as (row: Row) => V, -offset);
}

/** Which rows make one window and how they are ordered in it; see `Query.window`. */
export type Over<Row> = {
  /**
   * Rows with equal keys, compared structurally like join keys, form a partition: a column or
   * dotted path, several paths, or a function of the row. Absent: one partition.
   */
  readonly partitionBy?: Path<Row> | readonly Path<Row>[] | ((row: Row) => unknown);
  /** The order of rows in a partition, as in `orderBy`; ties keep input order. */
  readonly orderBy?: OrderKey<Row> | readonly OrderKey<Row>[];
  /**
   * The rows around the current one that aggregates fold, as offsets in window order: `[-2, 0]` is
   * the two rows before and the current one, `±Infinity` leaves an end open. Default:
   * `[-Infinity, 0]` with `orderBy`, the whole partition without.
   *
   * Unlike SQL's default `RANGE` frame, offsets count rows: a row's peers (equal in `orderBy`) are
   * not pulled into its frame together, so a running sum differs between peers. Window functions
   * such as `rank` ignore the frame. The ends must be integers or infinite, `from <= to`.
   *
   * Cost per partition of n rows: the whole partition is folded once; a frame open at the start
   * folds each row once; any other frame is folded anew for every row, n × its width.
   */
  readonly frame?: Frame;
};

/** Runtime shape of `Over` without conditional path types, keeping `Query` covariant. */
export type RawOver<Row> = {
  readonly partitionBy?: PropertyKey | readonly PropertyKey[] | ((row: Row) => unknown);
  readonly orderBy?: OrderKey<Row> | readonly OrderKey<Row>[];
  readonly frame?: Frame;
};

/** The columns a window adds: window functions, aggregates or specs. */
export type WindowColumns<Row, Out> = {
  readonly [P in keyof Out]: WindowFunction<Row, Out[P]> | Spec<Row, Out[P]>;
};

/** Computes the columns of a window for every row and adds them, keeping the rows in place. */
export function* windowed<Row>(
  source: Iterable<Row>,
  over: RawOver<Row>,
  columns: WindowColumns<Row, object>,
): Generator<object> {
  const rows = [...source];
  const added = rows.map(() => ({}) as Record<string, unknown>);
  const order = over.orderBy === undefined ? [] : [over.orderBy].flat();
  const compare = comparator(order as OrderKey<Row>[]);
  const frame = over.frame ?? (order.length > 0 ? [-Infinity, 0] : [-Infinity, Infinity]);
  for (const indices of partitions(rows, over.partitionBy)) {
    indices.sort((i, j) => compare(rows[i]!, rows[j]!));
    const partition = indices.map((i) => rows[i]!);
    const peers = (a: number, b: number) => compare(partition[a]!, partition[b]!) === 0;
    for (const [name, column] of Object.entries(columns) as [
      string,
      WindowFunction<Row, unknown> | Spec<Row, unknown>,
    ][]) {
      const values =
        column instanceof WindowFunction
          ? computed(computeOf(column), partition, peers)
          : folded(compile(column), partition, frame);
      indices.forEach((i, at) => (added[i]![name] = values[at]));
    }
  }
  for (const [i, row] of rows.entries()) yield withColumns(row, added[i]!);
}

/** The values of a window function for a partition, one per row. */
function computed<Row>(
  compute: Compute<Row, unknown>,
  rows: readonly Row[],
  peers: (a: number, b: number) => boolean,
): readonly unknown[] {
  const values = compute({ rows, peers });
  if (values.length !== rows.length)
    throw new RangeError(
      `A window function gave ${values.length} values for a partition of ${rows.length} rows`,
    );
  return values;
}

/** Rows around the current one, as offsets from it; `±Infinity` for open ends. */
export type Frame = readonly [from: number, to: number];

/** Throws unless the frame's ends are integers or infinite and the start is not after the end. */
export function checkFrame([from, to]: Frame): void {
  const end = (offset: number) => Number.isInteger(offset) || Math.abs(offset) === Infinity;
  if (!end(from) || !end(to) || from > to || from === Infinity || to === -Infinity)
    throw new RangeError(
      `A frame needs integer or infinite offsets [from, to] with from <= to, got [${from}, ${to}]`,
    );
}

/**
 * The value of the aggregate over the frame of every row of a partition. By the aggregate
 * contract, a whole-partition frame is folded once and its value shared by every row; a frame open
 * at the start only grows, so it is folded incrementally in linear time; any other frame is folded
 * from scratch for every row.
 */
function folded<Row>(
  { init, step, done }: AggregateDefinition<Row, unknown, unknown>,
  rows: readonly Row[],
  [from, to]: Frame,
): unknown[] {
  const last = rows.length - 1;
  if (from === -Infinity && to === Infinity) {
    let state = init();
    for (const row of rows) state = step(state, row);
    const value = done(state);
    return rows.map(() => value);
  }
  if (from === -Infinity) {
    let state = init();
    let next = 0;
    return rows.map((_, i) => {
      for (const end = Math.min(last, i + to); next <= end; next++)
        state = step(state, rows[next]!);
      return done(state);
    });
  }
  return rows.map((_, i) => {
    let state = init();
    for (let j = Math.max(0, i + from), end = Math.min(last, i + to); j <= end; j++)
      state = step(state, rows[j]!);
    return done(state);
  });
}

/** Resolves `partitionBy` into a key selector, or `undefined` when all rows share one partition. */
function partitionKey<Row>(by: RawOver<Row>["partitionBy"]): ((row: Row) => unknown) | undefined {
  if (by === undefined) return undefined;
  if (typeof by === "function") return by;
  if (typeof by === "object") {
    if (by.length === 0) return undefined;
    if (by.length === 1) return reader<Row>(by[0]!);
    const reads = by.map((path) => reader<Row>(path));
    return (row) => reads.map((read) => read(row));
  }
  return reader<Row>(by);
}

/** The positions of the rows of each partition, in input order. */
function partitions<Row>(rows: readonly Row[], by: RawOver<Row>["partitionBy"]): number[][] {
  const key = partitionKey(by);
  if (key === undefined) return rows.length === 0 ? [] : [rows.map((_, i) => i)];
  const index = new KeyMap<number[]>();
  const all: number[][] = [];
  rows.forEach((row, i) => {
    const k = key(row);
    const partition = index.get(k);
    if (partition) partition.push(i);
    else {
      const created = [i];
      index.set(k, created);
      all.push(created);
    }
  });
  return all;
}
