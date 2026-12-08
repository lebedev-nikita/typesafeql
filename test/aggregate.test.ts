import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import {
  aggregate,
  array,
  avg,
  byKey,
  count,
  derive,
  every,
  filter,
  first,
  from,
  last,
  max,
  min,
  record,
  some,
  sum,
  type Aggregate,
} from "../src/index.ts";

type Sale = { shop: string; item: string; price: number | null; at: Date };
const day = (d: number) => new Date(Date.UTC(2026, 0, d));
const sales: Sale[] = [
  { shop: "a", item: "pen", price: 2, at: day(3) },
  { shop: "b", item: "ink", price: null, at: day(1) },
  { shop: "a", item: "cup", price: 5, at: day(2) },
  { shop: "c", item: "pen", price: 3, at: day(4) },
];
const none: Sale[] = [];

describe("count", () => {
  test("counts the rows of the whole query", () => {
    const n = from(sales).agg(count());

    expect(n).toBe(4);
    expect(from(none).agg(count())).toBe(0);
    expectTypeOf(n).toEqualTypeOf<number>();
  });
});

describe("specs", () => {
  test("an object of aggregates, nested to any depth, gives a result of the same shape", () => {
    const result = from(sales).agg({
      n: count(),
      priced: count((sale) => sale.price !== null),
      nested: { pens: count((sale) => sale.item === "pen"), deeper: { all: count() } },
    });

    expect(result).toEqual({ n: 4, priced: 3, nested: { pens: 2, deeper: { all: 4 } } });
    expectTypeOf(result).toEqualTypeOf<{
      n: number;
      priced: number;
      nested: { pens: number; deeper: { all: number } };
    }>();
  });

  test("a column that does not exist is a type error", () => {
    // @ts-expect-error no such column
    from(sales).agg({ n: sum((sale) => sale.prise) });
  });
});

describe("sum", () => {
  test("adds the values, skipping null and undefined; 0 over no rows", () => {
    expect(from(sales).agg(sum((sale) => sale.price))).toBe(10);
    expect(from([undefined, 1]).agg(sum((n) => n))).toBe(1);
    expect(from(none).agg(sum((sale) => sale.price))).toBe(0);
  });
});

describe("avg", () => {
  test("is the mean of the values, skipping null and undefined; null over none", () => {
    const mean = from(sales).agg(avg((sale) => sale.price));

    expect(mean).toBeCloseTo(10 / 3);
    expect(from(none).agg(avg((sale) => sale.price))).toBeNull();
    expect(from([null, undefined]).agg(avg((n) => n))).toBeNull();
    expectTypeOf(mean).toEqualTypeOf<number | null>();
  });
});

describe("min and max", () => {
  test("are the least and greatest values, skipping null and undefined; null over none", () => {
    const result = from(sales).agg({
      cheapest: min((sale) => sale.price),
      dearest: max((sale) => sale.price),
      first: min((sale) => sale.item),
      latest: max((sale) => sale.at),
    });

    expect(result).toEqual({ cheapest: 2, dearest: 5, first: "cup", latest: day(4) });
    expectTypeOf(result).toEqualTypeOf<{
      cheapest: number | null;
      dearest: number | null;
      first: string | null;
      latest: Date | null;
    }>();
    expect(from(none).agg({ a: min((sale) => sale.price), b: max((sale) => sale.at) })).toEqual({
      a: null,
      b: null,
    });
  });

  test("compare as orderBy does: numerically, not as strings", () => {
    expect(from([9, 10, 2]).agg({ min: min((n) => n), max: max((n) => n) })).toEqual({
      min: 2,
      max: 10,
    });
  });
});

describe("first and last", () => {
  test("are the first and last rows; null over no rows", () => {
    const result = from(sales).agg({ first: first(), last: last() });

    expect(result).toEqual({ first: sales[0], last: sales[3] });
    expectTypeOf(result).toEqualTypeOf<{ first: Sale | null; last: Sale | null }>();
    expect(from(none).agg({ first: first(), last: last() })).toEqual({ first: null, last: null });
  });
});

describe("array", () => {
  test("collects the rows, or a value of each row, in order", () => {
    const result = from(sales).agg({ rows: array(), items: array((sale) => sale.item) });

    expect(result).toEqual({ rows: sales, items: ["pen", "ink", "cup", "pen"] });
    expectTypeOf(result).toEqualTypeOf<{ rows: Sale[]; items: string[] }>();
    expect(from(none).agg(array())).toEqual([]);
  });
});

describe("every and some", () => {
  test("tell whether every row, or some row, passes; true and false over no rows", () => {
    const result = from(sales).agg({
      allPriced: every((sale) => sale.price !== null),
      somePen: some((sale) => sale.item === "pen"),
    });

    expect(result).toEqual({ allPriced: false, somePen: true });
    expectTypeOf(result).toEqualTypeOf<{ allPriced: boolean; somePen: boolean }>();
    expect(from(none).agg({ all: every(() => false), any: some(() => true) })).toEqual({
      all: true,
      any: false,
    });
  });
});

describe("filter", () => {
  test("feeds an aggregate or a spec only the rows the predicate accepts (SQL FILTER)", () => {
    const result = from(sales).agg({
      pens: filter((sale) => sale.item === "pen", { n: count(), total: sum((sale) => sale.price) }),
      shopA: filter(
        (sale) => sale.shop === "a",
        array((sale) => sale.item),
      ),
    });

    expect(result).toEqual({ pens: { n: 2, total: 5 }, shopA: ["pen", "cup"] });
    expectTypeOf(result).toEqualTypeOf<{ pens: { n: number; total: number }; shopA: string[] }>();
  });

  test("the predicate and the wrapped aggregate both see the row type", () => {
    // @ts-expect-error no such column
    from(sales).agg(filter((sale) => sale.shp === "a", count()));
    from(sales).agg(
      filter(
        (sale) => sale.shop === "a",
        // @ts-expect-error no such column
        array((sale) => sale.itm),
      ),
    );
  });
});

describe("derive", () => {
  test("computes a value from the result of an aggregate or a spec", () => {
    const result = from(sales).agg({
      firstItem: derive(first(), (sale) => sale?.item ?? null),
      share: derive({ priced: count((sale) => sale.price !== null), all: count() }, (r) =>
        r.all === 0 ? 0 : r.priced / r.all,
      ),
    });

    expect(result).toEqual({ firstItem: "pen", share: 0.75 });
    expectTypeOf(result).toEqualTypeOf<{ firstItem: string | null; share: number }>();
  });
});

describe("byKey", () => {
  test("groups the rows by a key into a Map, in order of first appearance", () => {
    const byItem = from(sales).agg(byKey((sale) => sale.item, count()));

    expect([...byItem]).toEqual([
      ["pen", 2],
      ["ink", 1],
      ["cup", 1],
    ]);
    expectTypeOf(byItem).toEqualTypeOf<Map<string, number>>();
    expect(from(none).agg(byKey((sale) => sale.item, count())).size).toBe(0);
  });

  test("compares keys structurally and keeps the first key of a group", () => {
    const byPair = from(sales).agg(
      byKey(
        (sale) => ({ item: sale.item, cheap: (sale.price ?? 0) < 3 }),
        array((s) => s.shop),
      ),
    );

    expect([...byPair]).toEqual([
      [{ item: "pen", cheap: true }, ["a"]],
      [{ item: "ink", cheap: true }, ["b"]],
      [{ item: "cup", cheap: false }, ["a"]],
      [{ item: "pen", cheap: false }, ["c"]],
    ]);
  });

  test("nests, and the nested specs see the row type", () => {
    const nested = from(sales).agg(
      byKey(
        (sale) => sale.shop,
        byKey(
          (sale) => sale.item,
          sum((sale) => sale.price),
        ),
      ),
    );

    expect(nested.get("a")?.get("cup")).toBe(5);
    expectTypeOf(nested).toEqualTypeOf<Map<string, Map<string, number>>>();
  });
});

describe("record", () => {
  const shops = ["a", "b", "c", "d"] as const;
  type Shop = (typeof shops)[number];

  test("groups the rows by a key of a known domain, every key present, empty groups included", () => {
    const perShop = from(sales).agg(
      record(
        shops,
        (sale) => sale.shop as Shop,
        filter((sale) => sale.price !== null, count()),
      ),
    );

    expect(perShop).toEqual({ a: 2, b: 0, c: 1, d: 0 });
    expectTypeOf(perShop).toEqualTypeOf<Record<Shop, number>>();
    expect(from(none).agg(record(shops, (sale) => sale.shop as Shop, array()))).toEqual({
      a: [],
      b: [],
      c: [],
      d: [],
    });
  });

  test("throws on a key outside the domain", () => {
    expect(() =>
      from(sales).agg(record(["a", "b"], (sale) => sale.shop as "a" | "b", count())),
    ).toThrow('record: the key "c" is not in the domain "a", "b"');
  });

  test("a key of another type than the domain is a type error", () => {
    // @ts-expect-error a string key against a domain of shops
    record(shops, (sale: Sale) => sale.shop, count());
  });
});

describe("aggregate", () => {
  /** A custom aggregate: the product of the values. */
  const product = <Row>(value: (row: Row) => number) =>
    aggregate({
      init: () => 1,
      step: (total: number, row: Row) => total * value(row),
      done: (total) => total,
    });

  test("defines a custom aggregate that works anywhere a built-in one does", () => {
    const result = from([{ n: 2 }, { n: 3 }, { n: 4 }]).agg({
      product: product((row) => row.n),
      odd: filter(
        (row) => row.n % 2 === 1,
        product((row) => row.n),
      ),
    });

    expect(result).toEqual({ product: 24, odd: 3 });
    expectTypeOf(product((row: { n: number }) => row.n)).toEqualTypeOf<
      Aggregate<{ n: number }, number>
    >();
    expectTypeOf(result).toEqualTypeOf<{ product: number; odd: number }>();
  });

  test("an aggregate of any rows fits rows of a type; one of other rows does not", () => {
    const anyRows: Aggregate<unknown, number> = count();
    const ofSales: Aggregate<Sale, number> = anyRows;
    // @ts-expect-error an aggregate of sales cannot fold numbers
    const ofNumbers: Aggregate<number, number> = ofSales;

    expect(from([1, 2]).agg(ofNumbers)).toBe(2);
  });
});
