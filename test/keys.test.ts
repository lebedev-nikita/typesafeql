import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { from } from "../src/index.ts";

describe("distinct", () => {
  test("keeps the first of equal rows, in input order", () => {
    const rows = from([3, 1, 3, 2, 1]).distinct().toArray();

    expect(rows).toEqual([3, 1, 2]);
    expectTypeOf(rows).toEqualTypeOf<number[]>();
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
