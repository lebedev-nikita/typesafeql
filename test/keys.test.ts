import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { asc, from } from "../src/index.ts";

describe("distinct", () => {
  test("keeps the first of equal rows, in input order", () => {
    const rows = from([3, 1, 3, 2, 1]).distinct().toArray();

    expect(rows).toEqual([3, 1, 2]);
    expectTypeOf(rows).toEqualTypeOf<number[]>();
  });

  const blocks = [
    { questionId: "q1", position: 2, text: "b" },
    { questionId: "q2", position: 1, text: "c" },
    { questionId: "q1", position: 1, text: "a" },
    { questionId: "q2", position: 1, text: "d" },
  ];

  test("by a column keeps the first row of each value, whole, in the current order", () => {
    const rows = from(blocks)
      .orderBy(asc((block) => block.position))
      .distinct("questionId")
      .toArray();

    expect(rows).toEqual([
      { questionId: "q2", position: 1, text: "c" },
      { questionId: "q1", position: 1, text: "a" },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ questionId: string; position: number; text: string }[]>();
  });

  test("by several columns keeps the first row of each combination", () => {
    const rows = from(blocks)
      .distinct("questionId", "position")
      .select((block) => block.text)
      .toArray();

    expect(rows).toEqual(["b", "c", "a"]);
  });

  test("by a function keeps the first row of each key, keys compared structurally", () => {
    const rows = from(blocks)
      .distinct((block) => [block.questionId, block.position])
      .select((block) => block.text)
      .toArray();

    expect(rows).toEqual(["b", "c", "a"]);
  });

  test("by dotted paths keeps the first row of each nested key, treating absent intermediates as null", () => {
    const orders: { id: number; customer: { country: string } | null; month: string }[] = [
      { id: 1, customer: { country: "UK" }, month: "2026-01" },
      { id: 2, customer: { country: "UK" }, month: "2026-02" },
      { id: 3, customer: null, month: "2026-01" },
      { id: 4, customer: null, month: "2026-01" },
    ];

    expect(from(orders).distinct("customer.country").select("id").toArray()).toEqual([1, 3]);
    expect(from(orders).distinct("customer.country", "month").select("id").toArray()).toEqual([
      1, 2, 3,
    ]);
    // @ts-expect-error no such nested property
    from(orders).distinct("customer.missing");
  });

  test("by a column that is not one is a compile error", () => {
    // @ts-expect-error not a column of the rows
    from(blocks).distinct("missing");
  });

  test("streams: it stops pulling once a limit has enough rows", () => {
    const pulled: number[] = [];
    const rows = from([1, 1, 2, 3])
      .where((n) => pulled.push(n) > 0)
      .distinct((n) => n)
      .limit(2)
      .toArray();

    expect(rows).toEqual([1, 2]);
    expect(pulled).toEqual([1, 1, 2]);
  });
});

describe("structural keys", () => {
  const distinct = (values: unknown[]) => from(values).distinct().toArray();

  test("primitives compare by SameValueZero and never collide across types", () => {
    expect(distinct([1, "1", 1n, true, "true", null, undefined, "null", "undefined"])).toEqual([
      1,
      "1",
      1n,
      true,
      "true",
      null,
      undefined,
      "null",
      "undefined",
    ]);
    expect(distinct([Number.NaN, Number.NaN, 0, -0])).toEqual([Number.NaN, 0]);
  });

  test("arrays compare element by element, recursively", () => {
    expect(
      distinct([["a", 1], ["a", 1], ["a", "1"], [["a"]], [["a"]], ['["a"]'], '["a"]']),
    ).toEqual([["a", 1], ["a", "1"], [["a"]], ['["a"]'], '["a"]']);
  });

  test("plain objects compare by their properties regardless of order, recursively", () => {
    expect(
      distinct([
        { a: 1, b: { c: [2] } },
        { b: { c: [2] }, a: 1 },
        { a: 1, b: { c: [3] } },
        Object.assign(Object.create(null) as object, { a: 1, b: { c: [2] } }),
      ]),
    ).toEqual([
      { a: 1, b: { c: [2] } },
      { a: 1, b: { c: [3] } },
    ]);
  });

  test("an undefined property differs from a missing one, and an object from an array", () => {
    expect(distinct([{}, { a: undefined }, [], { 0: "x" }, ["x"]])).toEqual([
      {},
      { a: undefined },
      [],
      { 0: "x" },
      ["x"],
    ]);
  });

  test("dates compare by time", () => {
    expect(distinct([new Date(5), new Date(5), [new Date(5)], [new Date(5)], 5])).toEqual([
      new Date(5),
      [new Date(5)],
      5,
    ]);
  });

  test("other objects and symbols compare by identity", () => {
    class Point {
      constructor(readonly x: number) {}
    }
    const shared = new Point(1);
    const symbol = Symbol("s");
    const rows = distinct([shared, shared, new Point(1), [shared], [shared], [symbol], [symbol]]);

    expect(rows).toHaveLength(4);
    expect(rows[0]).toBe(shared);
    expect(rows[1]).not.toBe(shared);
  });
});
