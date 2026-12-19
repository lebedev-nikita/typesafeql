import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { array, asc, count, desc, from, sum } from "../src/index.ts";

type Sale = { shop: string; item: string; price: number };
const sales: Sale[] = [
  { shop: "b", item: "pen", price: 2 },
  { shop: "a", item: "ink", price: 4 },
  { shop: "b", item: "cup", price: 5 },
  { shop: "a", item: "ink", price: 3 },
];

describe("groupBy", () => {
  test("by columns: one row per group with the columns and the aggregates, in order of first appearance", () => {
    const rows = from(sales)
      .groupBy("shop")
      .agg({ n: count(), total: sum((sale) => sale.price) })
      .toArray();

    expect(rows).toEqual([
      { shop: "b", n: 2, total: 7 },
      { shop: "a", n: 2, total: 7 },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ shop: string; n: number; total: number }[]>();
  });

  test("by several columns", () => {
    const rows = from(sales).groupBy("shop", "item").agg({ n: count() }).toArray();

    expect(rows).toEqual([
      { shop: "b", item: "pen", n: 1 },
      { shop: "a", item: "ink", n: 2 },
      { shop: "b", item: "cup", n: 1 },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ shop: string; item: string; n: number }[]>();
  });

  test("by a function: the columns of its object, compared structurally in any property order", () => {
    const rows = from(sales)
      .groupBy((sale) =>
        sale.price > 3
          ? { band: "high", odd: sale.price % 2 === 1 }
          : { odd: sale.price % 2 === 1, band: "low" },
      )
      .agg({ items: array((sale) => sale.item) })
      .toArray();

    expect(rows).toEqual([
      { odd: false, band: "low", items: ["pen"] },
      { band: "high", odd: false, items: ["ink"] },
      { band: "high", odd: true, items: ["cup"] },
      { odd: true, band: "low", items: ["ink"] },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ band: string; odd: boolean; items: string[] }[]>();
  });

  test("gives no rows over no rows", () => {
    expect(from<Sale>([]).groupBy("shop").agg({ n: count() }).toArray()).toEqual([]);
  });

  test("an aggregate wins over a key column of the same name", () => {
    const rows = from(sales).groupBy("shop").agg({ shop: count() }).toArray();

    expect(rows).toEqual([{ shop: 2 }, { shop: 2 }]);
    expectTypeOf(rows).toEqualTypeOf<{ shop: number }[]>();
  });

  test("narrowed rows group by their narrowed columns, and sort by the aggregates", () => {
    const references: { expected: string | null }[] = [
      { expected: "x" },
      { expected: null },
      { expected: "y" },
      { expected: "y" },
    ];

    const mostFrequent = from(references)
      .where((r): r is { expected: string } => r.expected !== null)
      .groupBy("expected")
      .agg({ n: count() })
      .orderBy(
        desc((r) => r.n),
        asc((r) => r.expected),
      )
      .first();

    expect(mostFrequent).toEqual({ expected: "y", n: 2 });
    expectTypeOf(mostFrequent).toEqualTypeOf<{ expected: string; n: number } | null>();
  });

  test("runs again on every iteration", () => {
    const source = [{ k: 1 }];
    const query = from(source).groupBy("k").agg({ n: count() });

    expect(query.toArray()).toEqual([{ k: 1, n: 1 }]);
    source.push({ k: 1 });
    expect(query.toArray()).toEqual([{ k: 1, n: 2 }]);
  });

  test("a column that does not exist, or a key that is not an object, is a type error", () => {
    // @ts-expect-error no such column
    from(sales).groupBy("shp");
    // @ts-expect-error a group key is an object of columns
    from(sales).groupBy((sale) => sale.shop);
    from(sales)
      .groupBy("shop")
      // @ts-expect-error no such column
      .agg({ n: sum((sale) => sale.prise) });
  });

  test("by a path map: explicit output column names for nested paths, null when an intermediate is absent", () => {
    const orders: { month: string; customer: { country: string } | null; total: number }[] = [
      { month: "2026-01", customer: { country: "UK" }, total: 10 },
      { month: "2026-01", customer: { country: "UK" }, total: 20 },
      { month: "2026-01", customer: null, total: 5 },
    ];

    const rows = from(orders)
      .groupBy({ country: "customer.country", month: "month" })
      .agg({ n: count() })
      .toArray();

    expect(rows).toEqual([
      { country: "UK", month: "2026-01", n: 2 },
      { country: null, month: "2026-01", n: 1 },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ country: string | null; month: string; n: number }[]>();
    // @ts-expect-error no such nested path
    from(orders).groupBy({ country: "customer.missing" });
  });

  test("the spec is an object with a column per aggregate, not a bare aggregate", () => {
    expect(() =>
      from(sales)
        .groupBy("shop")
        // @ts-expect-error a bare aggregate has no column name
        .agg(count()),
    ).toThrow("an object with one column per aggregate");
  });
});
