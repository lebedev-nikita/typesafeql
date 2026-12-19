import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { from } from "../src/index.ts";

const marks = [
  { place: 1, field: "height", value: "tall" },
  { place: 1, field: "stance", value: "wide" },
  { place: 2, field: "height", value: "short" },
];

describe("toIndex", () => {
  test("looks values up by a composite key, compared structurally as join keys are; null when absent", () => {
    const index = from(marks).toIndex(
      (m) => [m.place, m.field],
      (m) => m.value,
    );

    expect(index.get([1, "stance"])).toBe("wide");
    expect(index.get([2, "stance"])).toBeNull();
    expect(index.has([2, "height"])).toBe(true);
    expect(index.size).toBe(3);
    expectTypeOf(index.get([1, "height"])).toEqualTypeOf<string | null>();
  });

  test("without a value, indexes the rows themselves", () => {
    const index = from(marks).toIndex((m) => ({ place: m.place, field: m.field }));

    expect(index.get({ field: "height", place: 2 })).toBe(marks[2]);
  });

  test("primitives compare by SameValueZero and never across types; the last row of a key wins", () => {
    const index = from([
      { key: 1, n: "a" },
      { key: "1", n: "b" },
      { key: 1, n: "c" },
    ]).toIndex(
      (row) => row.key,
      (row) => row.n,
    );

    expect(index.get(1)).toBe("c");
    expect(index.get("1")).toBe("b");
    expect(index.size).toBe(2);
  });

  test("accepts column names and dotted paths for the key and value", () => {
    const orders: { id: number; customer: { code: string } | null; total: number }[] = [
      { id: 1, customer: { code: "uk" }, total: 10 },
      { id: 2, customer: null, total: 20 },
    ];

    const byCode = from(orders).toIndex("customer.code", "total");
    const whole = from(orders).toIndex("id");

    expect(byCode.get("uk")).toBe(10);
    expect(byCode.get(null)).toBe(20);
    expect(whole.get(1)).toBe(orders[0]);
    expectTypeOf(byCode.get("uk")).toEqualTypeOf<number | null>();
    expectTypeOf(whole.get(1)).toEqualTypeOf<{
      id: number;
      customer: { code: string } | null;
      total: number;
    } | null>();
    // @ts-expect-error no such nested path
    from(orders).toIndex("customer.missing");
  });

  test("a key of another type is a type error", () => {
    const index = from(marks).toIndex((m) => [m.place, m.field]);

    // @ts-expect-error the parts of the key are a number and a string
    index.get(["1", "height"]);
  });
});
