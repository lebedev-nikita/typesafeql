import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { count, from } from "../src/index.ts";

type Pair = { id: number; club: string; score: number | null };
const pairs: Pair[] = [
  { id: 1, club: "a", score: 3 },
  { id: 2, club: "b", score: 5 },
  { id: 3, club: "a", score: 7 },
  { id: 4, club: "b", score: 5 },
  { id: 5, club: "a", score: 7 },
  { id: 6, club: "c", score: null },
];
const ids = (rows: Iterable<{ id: number }>) => [...rows].map((row) => row.id);

describe("whereMax and whereMin", () => {
  test("without per, keep the rows of the greatest or least value of the whole query, ties included", () => {
    const best = from(pairs).whereMax("score");

    expect(ids(best)).toEqual([3, 5]);
    expect(ids(from(pairs).whereMin("score"))).toEqual([1]);
    expectTypeOf(best.toArray()).toEqualTypeOf<Pair[]>();
  });

  test("per a column, keep the best rows of each group, in input order", () => {
    expect(ids(from(pairs).whereMax("score", { per: "club" }))).toEqual([2, 3, 4, 5]);
    expect(ids(from(pairs).whereMin("score", { per: "club" }))).toEqual([1, 2, 4]);
  });

  test("per several columns or a function, groups compare structurally", () => {
    const rows = [
      { id: 1, x: 1, y: [1], n: 2 },
      { id: 2, x: 1, y: [1], n: 4 },
      { id: 3, x: 1, y: [2], n: 1 },
    ];

    expect(ids(from(rows).whereMax("n", { per: ["x", "y"] }))).toEqual([2, 3]);
    expect(ids(from(rows).whereMax("n", { per: (row) => ({ y: row.y }) }))).toEqual([2, 3]);
  });

  test("a value may be a function of the row, and rows may be primitives", () => {
    expect(
      from([3, 1, 3, 2])
        .whereMax((n) => n)
        .toArray(),
    ).toEqual([3, 3]);
    expect(ids(from(pairs).whereMax((p) => -(p.score ?? 0), { per: "club" }))).toEqual([
      1, 2, 4, 6,
    ]);
  });

  test("skip null and undefined, as max does: a group without values gives no rows", () => {
    const rows = [
      { id: 1, at: undefined },
      { id: 2, at: 4 },
      { id: 3, at: null },
    ];

    expect(ids(from(rows).whereMin("at"))).toEqual([2]);
    expect(ids(from(pairs).whereMax("score", { per: "club" }))).not.toContain(6);
  });

  test("values compare as orderBy compares them: numbers numerically, dates by time", () => {
    const day = (d: number) => new Date(Date.UTC(2026, 0, d));
    const rows = [
      { id: 1, n: 10, at: day(2) },
      { id: 2, n: 9, at: day(2) },
    ];

    expect(ids(from(rows).whereMax("n"))).toEqual([1]);
    expect(ids(from(rows).whereMax("at"))).toEqual([1, 2]);
  });

  test("chained, break ties: the most frequent number of each id, the least of equal ones", () => {
    const rows = from([
      { id: "q", number: 2 },
      { id: "q", number: 1 },
      { id: "q", number: 1 },
      { id: "q", number: 2 },
      { id: "r", number: 5 },
    ])
      .groupBy("id", "number")
      .agg({ occurrences: count() })
      .whereMax("occurrences", { per: "id" })
      .whereMin("number", { per: "id" })
      .toArray();

    expect(rows).toEqual([
      { id: "q", number: 1, occurrences: 2 },
      { id: "r", number: 5, occurrences: 1 },
    ]);
  });

  test("read every row first, on every run, calling the value once per row", () => {
    let calls = 0;
    const query = from(pairs).whereMax((p) => (calls++, p.score));

    expect(calls).toBe(0);
    expect(ids(query)).toEqual([3, 5]);
    expect(calls).toBe(pairs.length);
    expect(ids(query)).toEqual([3, 5]);
  });

  test("accepts dotted paths for both the value and per", () => {
    const rows: { id: number; item: { score: number } | null; team: { name: string } | null }[] = [
      { id: 1, item: { score: 3 }, team: { name: "a" } },
      { id: 2, item: { score: 7 }, team: { name: "a" } },
      { id: 3, item: null, team: { name: "a" } },
      { id: 4, item: { score: 5 }, team: null },
      { id: 5, item: { score: 2 }, team: null },
    ];

    expect(ids(from(rows).whereMax("item.score", { per: "team.name" }))).toEqual([2, 4]);
    expect(ids(from(rows).whereMin("item.score", { per: ["team.name"] }))).toEqual([1, 5]);
    // @ts-expect-error no such nested path
    from(rows).whereMax("item.missing");
    // @ts-expect-error no such nested path in per
    from(rows).whereMax("item.score", { per: "team.missing" });
  });

  test("a column the rows lack, or one that is not orderable, is a type error", () => {
    // @ts-expect-error the rows have no column "points"
    from(pairs).whereMax("points");
    // @ts-expect-error an object is not orderable
    from([{ at: { x: 1 } }]).whereMin("at");
    // @ts-expect-error the rows have no column "team"
    from(pairs).whereMax("score", { per: "team" });
  });
});
