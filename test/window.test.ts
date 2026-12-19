import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import {
  aggregate,
  array,
  asc,
  avg,
  count,
  denseRank,
  derive,
  desc,
  first,
  from,
  lag,
  lead,
  rank,
  rowNumber,
  sum,
  windowFunction,
} from "../src/index.ts";

type Pair = { club: string; quadra: string; score: number };
const pairs: Pair[] = [
  { club: "LI", quadra: "Alpha", score: 5 },
  { club: "LS", quadra: "Beta", score: 2 },
  { club: "LI", quadra: "Gamma", score: 5 },
  { club: "LS", quadra: "Delta", score: 7 },
  { club: "LI", quadra: "Delta", score: 1 },
];

describe("window", () => {
  test("adds columns computed over each row's partition, keeping every row in place", () => {
    const rows = from(pairs)
      .window({ partitionBy: (p) => p.club, orderBy: desc((p) => p.score) }, { n: rowNumber() })
      .toArray();

    expect(rows.map((row) => [row.quadra, row.n])).toEqual([
      ["Alpha", 1],
      ["Beta", 2],
      ["Gamma", 2],
      ["Delta", 1],
      ["Delta", 3],
    ]);
    expectTypeOf(rows).toEqualTypeOf<
      { club: string; quadra: string; score: number; n: number }[]
    >();
  });

  test("without an over, the window is all rows in input order", () => {
    const rows = from(pairs)
      .window({ next: lead((p) => p.quadra), total: sum((p) => p.score) })
      .select((p) => [p.quadra, p.next, p.total])
      .toArray();

    expect(rows).toEqual([
      ["Alpha", "Beta", 20],
      ["Beta", "Gamma", 20],
      ["Gamma", "Delta", 20],
      ["Delta", "Delta", 20],
      ["Delta", null, 20],
    ]);
  });

  test("without an over, a bare window function is still rejected", () => {
    // @ts-expect-error pass an object with one column per window function
    expect(() => from(pairs).window(rowNumber())).toThrow(TypeError);
  });
});

describe("rank and denseRank", () => {
  test("give peers one rank; rank then skips, denseRank does not", () => {
    const rows = from([5, 7, 5, 1, 7, 7])
      .select((score) => ({ score }))
      .window({ orderBy: desc((row) => row.score) }, { rank: rank(), dense: denseRank() })
      .select((row) => [row.score, row.rank, row.dense])
      .toArray();

    expect(rows).toEqual([
      [5, 4, 2],
      [7, 1, 1],
      [5, 4, 2],
      [1, 6, 3],
      [7, 1, 1],
      [7, 1, 1],
    ]);
  });

  test("without an order every row of a partition is a peer", () => {
    const rows = from(pairs)
      .window({ partitionBy: (p) => p.club }, { rank: rank(), dense: denseRank() })
      .select((row) => [row.rank, row.dense])
      .toArray();

    expect(rows).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
  });

  test("the best pairs of every club, ties included", () => {
    const best = from(pairs)
      .window({ partitionBy: (p) => p.club, orderBy: desc((p) => p.score) }, { rank: rank() })
      .where((p) => p.rank === 1)
      .toArray();

    expect(best.map((p) => p.quadra)).toEqual(["Alpha", "Gamma", "Delta"]);
    expectTypeOf(best).toEqualTypeOf<
      { club: string; quadra: string; score: number; rank: number }[]
    >();
  });
});

describe("lag and lead", () => {
  test("are a value of the row before or after in the partition; null where there is none", () => {
    const rows = from(pairs)
      .window(
        { partitionBy: (p) => p.club, orderBy: desc((p) => p.score) },
        {
          previous: lag((p) => p.score),
          next: lead((p) => p.quadra),
          second: lead((p) => p.score, 2),
        },
      )
      .select((row) => [row.quadra, row.previous, row.next, row.second])
      .toArray();

    expect(rows).toEqual([
      ["Alpha", null, "Gamma", 1],
      ["Beta", 7, null, null],
      ["Gamma", 5, "Delta", null],
      ["Delta", null, "Beta", null],
      ["Delta", 5, null, null],
    ]);
  });

  test("a heading ends where the next one starts", () => {
    const headings = [
      { title: "b", start: 10 },
      { title: "a", start: 0 },
    ];
    const sections = from(headings)
      .window({ orderBy: asc((h) => h.start) }, { next: lead((h) => h.start) })
      .select(({ next, ...heading }) => ({ ...heading, end: next ?? 25 }))
      .toArray();

    expect(sections).toEqual([
      { title: "b", start: 10, end: 25 },
      { title: "a", start: 0, end: 10 },
    ]);
    expectTypeOf(sections).toEqualTypeOf<{ title: string; start: number; end: number }[]>();
  });

  test("a value of null is null too, and the offset must be an integer", () => {
    expect(
      from([{ v: null }, { v: 1 }])
        .window({}, { previous: lag((row) => row.v) })
        .select((row) => row.previous)
        .toArray(),
    ).toEqual([null, null]);
    expect(() => lag((row: number) => row, 1.5)).toThrow(RangeError);
  });

  test("a column that does not exist is a type error", () => {
    // @ts-expect-error no such column
    from(pairs).window({}, { previous: lag((p) => p.scor) });
  });
});

describe("aggregates over a window", () => {
  test("with an order, fold the rows from the start of the partition to the current one", () => {
    const rows = from(pairs)
      .window(
        { partitionBy: (p) => p.club, orderBy: desc((p) => p.score) },
        { running: sum((p) => p.score), seen: array((p) => p.quadra) },
      )
      .select((row) => [row.quadra, row.running, row.seen])
      .toArray();

    // Rows with equal scores (Alpha and Gamma) are not folded in together, unlike SQL's RANGE frame.
    expect(rows).toEqual([
      ["Alpha", 5, ["Alpha"]],
      ["Beta", 9, ["Delta", "Beta"]],
      ["Gamma", 10, ["Alpha", "Gamma"]],
      ["Delta", 7, ["Delta"]],
      ["Delta", 11, ["Alpha", "Gamma", "Delta"]],
    ]);
  });

  test("without an order, fold the whole partition", () => {
    const rows = from(pairs)
      .window({}, { total: sum((p) => p.score), n: count() })
      .window({ partitionBy: (p) => p.club }, { clubTotal: sum((p) => p.score) })
      .select((row) => [row.total, row.n, row.clubTotal])
      .toArray();

    expect(rows).toEqual([
      [20, 5, 11],
      [20, 5, 9],
      [20, 5, 11],
      [20, 5, 9],
      [20, 5, 11],
    ]);
  });
});

describe("frames", () => {
  const values = [1, 2, 3, 4].map((v) => ({ v }));
  const over = (frame: readonly [number, number]) =>
    from(values)
      .window({ orderBy: asc((row) => row.v), frame }, { s: sum((row) => row.v), n: count() })
      .select((row) => [row.s, row.n])
      .toArray();

  test("are row offsets around the current row", () => {
    expect(over([-1, 0])).toEqual([
      [1, 1],
      [3, 2],
      [5, 2],
      [7, 2],
    ]);
    expect(over([-1, 1])).toEqual([
      [3, 2],
      [6, 3],
      [9, 3],
      [7, 2],
    ]);
  });

  test("may be open at either end, and may leave out the current row", () => {
    expect(over([-Infinity, -1])).toEqual([
      [0, 0],
      [1, 1],
      [3, 2],
      [6, 3],
    ]);
    expect(over([1, Infinity])).toEqual([
      [9, 3],
      [7, 2],
      [4, 1],
      [0, 0],
    ]);
    expect(over([-Infinity, Infinity])).toEqual([
      [10, 4],
      [10, 4],
      [10, 4],
      [10, 4],
    ]);
  });

  test("a moving average over the current row and the one before", () => {
    const rows = from(pairs)
      .window({}, { total: sum((p) => p.score) })
      .window({ orderBy: asc((p) => p.quadra), frame: [-1, 0] }, { moving: avg((p) => p.score) })
      .select((p) => [p.quadra, p.score, p.total, p.moving])
      .toArray();

    // In quadra order: Alpha 5, Beta 2, Delta 7, Delta 1, Gamma 5 (ties keep input order).
    expect(rows).toEqual([
      ["Alpha", 5, 20, 5],
      ["Beta", 2, 20, 3.5],
      ["Gamma", 5, 20, 3],
      ["Delta", 7, 20, 4.5],
      ["Delta", 1, 20, 4],
    ]);
  });

  test("must be integers or infinite, the start not after the end", () => {
    const window = (frame: readonly [number, number]) =>
      from(values).window({ frame }, { n: count() });

    expect(() => window([0.5, 1])).toThrow(RangeError);
    expect(() => window([1, 0])).toThrow(RangeError);
    expect(() => window([Number.NaN, 0])).toThrow(RangeError);
    expect(() => window([Infinity, Infinity])).toThrow(RangeError);
  });
});

describe("the cost of aggregates over a window", () => {
  /** A count that records how often it steps and finishes. */
  const counting = () => {
    const calls = { steps: 0, dones: 0 };
    const counted = aggregate({
      init: () => 0,
      step: (n: number) => {
        calls.steps++;
        return n + 1;
      },
      done: (n) => {
        calls.dones++;
        return n;
      },
    });
    return { counted, calls };
  };
  const rows = Array.from({ length: 100 }, (_, i) => ({ i, group: i % 2 }));

  test("a whole-partition frame is folded once per partition", () => {
    const { counted, calls } = counting();
    const result = from(rows)
      .window({ partitionBy: (row) => row.group }, { n: counted })
      .toArray();

    expect(result.every((row) => row.n === 50)).toBe(true);
    expect(calls).toEqual({ steps: 100, dones: 2 });
  });

  test("a frame open at the start is folded incrementally, each row stepped once", () => {
    const { counted, calls } = counting();
    const result = from(rows)
      .window({ orderBy: asc((row) => row.i) }, { n: counted })
      .toArray();

    expect(result.map((row) => row.n)).toEqual(rows.map((row) => row.i + 1));
    expect(calls).toEqual({ steps: 100, dones: 100 });
  });

  test("a bounded frame is folded for every row", () => {
    const { counted, calls } = counting();
    from(rows)
      .window({ orderBy: asc((row) => row.i), frame: [-2, 0] }, { n: counted })
      .toArray();

    // 1 + 2 + 3 × 98 rows stepped.
    expect(calls).toEqual({ steps: 297, dones: 100 });
  });
});

describe("windowFunction", () => {
  /** A custom window function: the share of the row's value in its partition's total. */
  const share = <Row>(value: (row: Row) => number) =>
    windowFunction<Row, number>(({ rows }) => {
      const total = rows.reduce((sum, row) => sum + value(row), 0);
      return rows.map((row) => value(row) / total);
    });

  test("defines a custom window function over a whole partition", () => {
    const rows = from(pairs)
      .window({ partitionBy: (p) => p.club }, { share: share((p) => p.score) })
      .select((p) => p.share)
      .toArray();

    expect(rows).toEqual([5 / 11, 2 / 9, 5 / 11, 7 / 9, 1 / 11]);
    expectTypeOf(rows).toEqualTypeOf<number[]>();
  });

  test("throws when it gives a value count other than the partition's row count", () => {
    const broken = windowFunction(() => [1]);

    expect(() => from(pairs).window({}, { x: broken }).toArray()).toThrow(
      "gave 1 values for a partition of 5 rows",
    );
  });
});

describe("window", () => {
  test("partition keys compare structurally", () => {
    const rows = from(pairs)
      .window({ partitionBy: (p) => [p.club, p.score > 4] }, { n: count() })
      .select((p) => p.n)
      .toArray();

    expect(rows).toEqual([2, 1, 2, 1, 1]);
  });

  test("runs again on every iteration and leaves the input rows alone", () => {
    const source = [{ v: 1 }];
    const query = from(source).window({}, { n: count() });

    expect(query.toArray()).toEqual([{ v: 1, n: 1 }]);
    source.push({ v: 2 });
    expect(query.toArray()).toEqual([
      { v: 1, n: 2 },
      { v: 2, n: 2 },
    ]);
    expect(source).toEqual([{ v: 1 }, { v: 2 }]);
  });

  test("later windows see the columns of earlier ones; specs nest", () => {
    const trend = from(pairs)
      .window({}, { total: sum((p) => p.score) })
      .window(
        { partitionBy: (p) => p.club, orderBy: [asc((p) => p.quadra), desc((p) => p.score)] },
        {
          n: rowNumber(),
          dense: denseRank(),
          running: sum((p) => p.score),
          previous: lag((p) => p.score),
          seen: array((p) => p.quadra),
          stats: {
            n: count(),
            share: derive(
              sum((p) => p.score),
              (s) => s / 2,
            ),
          },
        },
      )
      .window(
        { orderBy: asc((p) => p.n), frame: [-2, 0] },
        { moving: avg((p) => p.score), share: derive(first(), (p) => p!.running / p!.total) },
      )
      .toArray();

    expect(trend[0]).toEqual({
      club: "LI",
      quadra: "Alpha",
      score: 5,
      total: 20,
      n: 1,
      dense: 1,
      running: 5,
      previous: null,
      seen: ["Alpha"],
      stats: { n: 1, share: 2.5 },
      moving: 5,
      share: 0.25,
    });
    expectTypeOf(trend).toEqualTypeOf<
      {
        club: string;
        quadra: string;
        score: number;
        total: number;
        n: number;
        dense: number;
        running: number;
        previous: number | null;
        seen: string[];
        stats: { n: number; share: number };
        moving: number | null;
        share: number;
      }[]
    >();
  });

  test("accepts column names and dotted paths in partitionBy, orderBy, lag and lead", () => {
    const rows: {
      id: number;
      month: string;
      customer: { country: string; tier: number } | null;
    }[] = [
      { id: 1, month: "2026-01", customer: { country: "UK", tier: 1 } },
      { id: 2, month: "2026-01", customer: { country: "UK", tier: 3 } },
      { id: 3, month: "2026-01", customer: null },
      { id: 4, month: "2026-02", customer: { country: "UK", tier: 2 } },
    ];

    const out = from(rows)
      .window(
        { partitionBy: "customer.country", orderBy: asc("customer.tier") },
        { prev: lag("customer.tier"), next: lead("id"), sumTier: sum("customer.tier") },
      )
      .select({ id: "id", prev: "prev", next: "next", sumTier: "sumTier" })
      .toArray();

    expect(out).toEqual([
      { id: 1, prev: null, next: 4, sumTier: 1 },
      { id: 2, prev: 2, next: null, sumTier: 6 },
      { id: 3, prev: null, next: null, sumTier: 0 },
      { id: 4, prev: 1, next: 2, sumTier: 3 },
    ]);
    expectTypeOf(out).toEqualTypeOf<
      { id: number; prev: number | null; next: number | null; sumTier: number }[]
    >();

    const byPair = from(rows)
      .window({ partitionBy: ["customer.country", "month"] }, { n: count() })
      .select("n")
      .toArray();
    expect(byPair).toEqual([2, 2, 1, 1]);

    from(rows).window(
      // @ts-expect-error no such nested path
      { partitionBy: "customer.missing" },
      { n: count() },
    );
    // @ts-expect-error no such nested path in lag
    from(rows).window({}, { prev: lag("customer.missing") });
    // @ts-expect-error no such nested path in lead
    from(rows).window({}, { next: lead("customer.missing") });
  });

  test("columns and keys that do not exist are type errors", () => {
    from(pairs).window(
      // @ts-expect-error no such column
      { partitionBy: (p) => p.clubb },
      { n: rowNumber() },
    );
    // @ts-expect-error no such column
    from(pairs).window({}, { total: sum((p) => p.scor) });
  });

  test("rows that are not objects cannot take columns", () => {
    // @ts-expect-error a number row has no columns
    const query = from([1, 2]).window({}, { n: count() });

    expect(() => query.toArray()).toThrow("from({ alias: source })");
  });

  test("the columns are an object, not a bare aggregate or window function", () => {
    // @ts-expect-error a bare aggregate has no column name
    expect(() => from(pairs).window({}, count())).toThrow("an object with one column per");
    // @ts-expect-error a bare window function has no column name
    expect(() => from(pairs).window({}, rowNumber())).toThrow("an object with one column per");
  });
});
