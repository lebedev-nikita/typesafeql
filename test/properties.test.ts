// Joins, grouping and windows against naive reference implementations on random data. The
// references use only arrays, loops and a recursive equality written from the documented rules,
// never the library's own key or order code.
import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import {
  array,
  asc,
  avg,
  byKey,
  count,
  denseRank,
  every,
  first,
  from,
  fullJoin,
  lag,
  last,
  lead,
  max,
  min,
  rank,
  rowNumber,
  some,
  sum,
} from "../src/index.ts";

type Key = number | string | null | undefined | readonly [number, string];
type Row = { id: number; k: Key; v: number | null; o: number | null };

/** Keys that collide often, across types too: 1 and "1", null and undefined, tuples. */
const key: fc.Arbitrary<Key> = fc.oneof(
  fc.constantFrom(null, undefined),
  fc.integer({ min: 0, max: 3 }),
  fc.constantFrom("0", "1", "a"),
  fc.tuple(fc.integer({ min: 0, max: 2 }), fc.constantFrom("x", "y")),
);
const rows: fc.Arbitrary<Row[]> = fc
  .array(
    fc.record({
      k: key,
      v: fc.option(fc.integer({ min: -5, max: 5 }), { nil: null }),
      o: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
    }),
    { maxLength: 12 },
  )
  .map((list) => list.map((row, id) => ({ id, ...row })));

/** The documented key equality: SameValueZero for primitives, element by element for tuples. */
function same(a: Key, b: Key): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((part, i) => same(part as Key, b[i] as Key));
  if (Array.isArray(a) || Array.isArray(b)) return false;
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

const property = <T>(arbitrary: fc.Arbitrary<T>, check: (value: T) => void) =>
  fc.assert(fc.property(arbitrary, check), { numRuns: 300 });

describe("joins match a nested loop over the documented key equality", () => {
  const sides = fc.tuple(rows, rows);

  test("join, leftJoin and joinMany on keys and on a predicate", () => {
    property(sides, ([left, right]) => {
      const matches = (l: Row) => right.filter((r) => same(l.k, r.k));
      const inner = left.flatMap((l) => matches(l).map((r) => ({ ...l, r })));
      const outer = left.flatMap((l): (Row & { r: Row | null })[] =>
        matches(l).length > 0 ? matches(l).map((r) => ({ ...l, r })) : [{ ...l, r: null }],
      );
      const many = left.map((l) => ({ ...l, r: matches(l) }));
      const byKeys = [(l: Row) => l.k, (r: Row) => r.k] as const;
      const on = (l: Row, r: Row) => same(l.k, r.k);

      expect(
        from(left)
          .join({ r: right }, ...byKeys)
          .toArray(),
      ).toEqual(inner);
      expect(from(left).join({ r: right }, on).toArray()).toEqual(inner);
      expect(
        from(left)
          .leftJoin({ r: right }, ...byKeys)
          .toArray(),
      ).toEqual(outer);
      expect(from(left).leftJoin({ r: right }, on).toArray()).toEqual(outer);
      expect(
        from(left)
          .joinMany({ r: right }, ...byKeys)
          .toArray(),
      ).toEqual(many);
      expect(from(left).joinMany({ r: right }, on).toArray()).toEqual(many);
    });
  });

  test("semiJoin and antiJoin on keys and on a predicate", () => {
    property(sides, ([left, right]) => {
      const has = (l: Row) => right.some((r) => same(l.k, r.k));
      const on = (l: Row, r: Row) => same(l.k, r.k);

      expect(
        from(left)
          .semiJoin(
            right,
            (l) => l.k,
            (r) => r.k,
          )
          .toArray(),
      ).toEqual(left.filter(has));
      expect(from(left).semiJoin(right, on).toArray()).toEqual(left.filter(has));
      expect(
        from(left)
          .antiJoin(
            right,
            (l) => l.k,
            (r) => r.k,
          )
          .toArray(),
      ).toEqual(left.filter((l) => !has(l)));
      expect(from(left).antiJoin(right, on).toArray()).toEqual(left.filter((l) => !has(l)));
    });
  });

  test("fullJoin on keys and on a predicate", () => {
    property(sides, ([left, right]) => {
      const expected: { l: Row | null; r: Row | null }[] = [];
      for (const l of left) {
        const found = right.filter((r) => same(l.k, r.k));
        if (found.length === 0) expected.push({ l, r: null });
        for (const r of found) expected.push({ l, r });
      }
      for (const r of right) if (!left.some((l) => same(l.k, r.k))) expected.push({ l: null, r });

      expect(
        fullJoin(
          { l: left },
          { r: right },
          (l) => l.k,
          (r) => r.k,
        ).toArray(),
      ).toEqual(expected);
      expect(fullJoin({ l: left }, { r: right }, (l, r) => same(l.k, r.k)).toArray()).toEqual(
        expected,
      );
    });
  });

  test("crossJoin, plain and lateral", () => {
    property(sides, ([left, right]) => {
      expect(from(left).crossJoin({ r: right }).toArray()).toEqual(
        left.flatMap((l) => right.map((r) => ({ ...l, r }))),
      );
      expect(
        from(left)
          .crossJoin({ r: (l) => right.filter((r) => r.id <= l.id) })
          .toArray(),
      ).toEqual(left.flatMap((l) => right.filter((r) => r.id <= l.id).map((r) => ({ ...l, r }))));
    });
  });
});

/** The groups of the rows by the documented key equality, in order of first appearance. */
function groups(list: readonly Row[]): { key: Key; rows: Row[] }[] {
  const all: { key: Key; rows: Row[] }[] = [];
  for (const row of list) {
    const group = all.find((g) => same(g.key, row.k));
    if (group) group.rows.push(row);
    else all.push({ key: row.k, rows: [row] });
  }
  return all;
}

const values = (list: readonly Row[]) => list.map((row) => row.v).filter((v) => v !== null);

/** Every aggregate over a list of rows, computed with plain array operations. */
function reference(list: readonly Row[]) {
  const present = values(list);
  return {
    n: list.length,
    positive: list.filter((row) => (row.v ?? 0) > 0).length,
    total: present.reduce((a, b) => a + b, 0),
    mean: present.length === 0 ? null : present.reduce((a, b) => a + b, 0) / present.length,
    least: present.length === 0 ? null : Math.min(...present),
    greatest: present.length === 0 ? null : Math.max(...present),
    first: list[0] ?? null,
    last: list.at(-1) ?? null,
    ids: list.map((row) => row.id),
    all: list.every((row) => row.v !== null),
    any: list.some((row) => row.v === 0),
  };
}

const spec = {
  n: count<Row>(),
  positive: count((row: Row) => (row.v ?? 0) > 0),
  total: sum((row: Row) => row.v),
  mean: avg((row: Row) => row.v),
  least: min((row: Row) => row.v),
  greatest: max((row: Row) => row.v),
  first: first<Row>(),
  last: last<Row>(),
  ids: array((row: Row) => row.id),
  all: every((row: Row) => row.v !== null),
  any: some((row: Row) => row.v === 0),
};

describe("grouping matches grouping by the documented key equality", () => {
  test("agg over the whole query", () => {
    property(rows, (list) => {
      expect(from(list).agg(spec)).toEqual(reference(list));
    });
  });

  test("groupBy a function, then agg", () => {
    property(rows, (list) => {
      expect(
        from(list)
          .groupBy((row) => ({ k: row.k }))
          .agg(spec)
          .toArray(),
      ).toEqual(groups(list).map((g) => ({ k: g.key, ...reference(g.rows) })));
    });
  });

  test("byKey", () => {
    property(rows, (list) => {
      expect([...from(list).agg(byKey((row) => row.k, spec))]).toEqual(
        groups(list).map((g) => [g.key, reference(g.rows)]),
      );
    });
  });
});

/** The documented order of `o`: numbers ascending, null last; ties keep input order. */
const before = (a: Row, b: Row) => (a.o !== null && (b.o === null || a.o < b.o) ? true : false);
const peers = (a: Row, b: Row) => a.o === b.o;

describe("windows match per-row formulas over sorted partitions", () => {
  const frames = fc.constantFrom<readonly [number, number]>(
    [-Infinity, 0],
    [-Infinity, -1],
    [-1, 1],
    [0, Infinity],
    [2, 3],
    [-Infinity, Infinity],
  );

  test("ranking functions, offsets and frames", () => {
    property(fc.tuple(rows, frames), ([list, frame]) => {
      const expected = new Map<number, object>();
      for (const group of groups(list)) {
        const sorted = group.rows
          .map((row, i) => ({ row, i }))
          .sort((a, b) => (before(a.row, b.row) ? -1 : before(b.row, a.row) ? 1 : a.i - b.i))
          .map(({ row }) => row);
        sorted.forEach((row, i) => {
          const lower = sorted.filter((other) => before(other, row));
          const window = sorted.slice(Math.max(0, i + frame[0]), Math.max(0, i + frame[1] + 1));
          expected.set(row.id, {
            ...row,
            n: i + 1,
            rank: lower.length + 1,
            dense: new Set(lower.map((other) => other.o)).size + 1,
            previous: sorted[i - 1]?.v ?? null,
            next: i + 2 < sorted.length ? sorted[i + 2]!.v : null,
            total: values(window).reduce((a, b) => a + b, 0),
            ids: window.map((other) => other.id),
          });
        });
        // Peers are the rows with equal `o`; the formulas above must agree with that.
        for (const a of sorted) for (const b of sorted) if (peers(a, b)) expect(a.o).toBe(b.o);
      }

      expect(
        from(list)
          .window(
            { partitionBy: (row) => row.k, orderBy: asc((row) => row.o), frame },
            {
              n: rowNumber(),
              rank: rank(),
              dense: denseRank(),
              previous: lag((row) => row.v),
              next: lead((row) => row.v, 2),
              total: sum((row) => row.v),
              ids: array((row) => row.id),
            },
          )
          .toArray(),
      ).toEqual(list.map((row) => expected.get(row.id)));
    });
  });
});
