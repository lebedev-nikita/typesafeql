import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import {
  aggregate,
  array,
  asc,
  avg,
  byKey,
  concat,
  count,
  derive,
  desc,
  every,
  filter,
  first,
  from,
  last,
  lastValue,
  max,
  min,
  recordUnsafe,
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

  test("with sort keys are the first and last rows in that order, as orderBy sorts", () => {
    const result = from(sales)
      .groupBy("item")
      .agg({
        cheapest: first(asc((sale) => sale.price)),
        latest: last(asc((sale) => sale.at)),
        earliestDear: first(
          desc((sale) => sale.price),
          asc((sale) => sale.at),
        ),
      })
      .select((group) => [
        group.item,
        group.cheapest?.shop,
        group.latest?.shop,
        group.earliestDear?.shop,
      ])
      .toArray();

    // Null prices sort last; "pen" sold for 2 at a, then for 3 at c.
    expect(result).toEqual([
      ["pen", "a", "c", "c"],
      ["ink", "b", "b", "b"],
      ["cup", "a", "a", "a"],
    ]);
  });

  test("with sort keys, ties keep input order: first gives the earliest, last the latest", () => {
    const rows = [
      { id: 1, score: 5 },
      { id: 2, score: 9 },
      { id: 3, score: 9 },
    ];

    const result = from(rows).agg({
      first: first(desc((row) => row.score)),
      last: last(asc((row) => row.score)),
    });

    expect(result).toEqual({ first: rows[1], last: rows[2] });
    expectTypeOf(result).toEqualTypeOf<{
      first: { id: number; score: number } | null;
      last: { id: number; score: number } | null;
    }>();
  });

  test("take column names as orderBy does, and still give the whole row", () => {
    const result = from(sales)
      .groupBy("item")
      .agg({ dearest: first(desc("price")), latest: last(asc("at")) })
      .select((group) => [group.item, group.dearest?.shop, group.latest?.shop])
      .toArray();

    expect(result).toEqual([
      ["pen", "c", "c"],
      ["ink", "b", "b"],
      ["cup", "a", "a"],
    ]);
    const typed = from(sales).agg({ dearest: first(desc("price")) });
    expectTypeOf(typed).toEqualTypeOf<{ dearest: Sale | null }>();
  });

  test("given only selectors, outside a spec, take the row type from them", () => {
    const latest = last(asc((sale: Sale) => sale.at));

    expectTypeOf(latest).toEqualTypeOf<Aggregate<Sale, Sale | null>>();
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

describe("lastValue", () => {
  test("is the last value that is neither null nor undefined; null over none", () => {
    const result = from(sales).agg({ price: lastValue((sale) => sale.price) });

    expect(result).toEqual({ price: 3 });
    expectTypeOf(result).toEqualTypeOf<{ price: number | null }>();
    expect(from(sales.slice(1, 2)).agg(lastValue((sale) => sale.price))).toBeNull();
  });

  test("over a running frame, carries the last value forward (LAST_VALUE IGNORE NULLS)", () => {
    const questions = [
      { title: "Look at the picture", carry: "picture" },
      { title: "What is in it?", carry: null },
      { title: "Plain question", carry: "" },
      { title: "Another", carry: null },
    ];

    const carried = from(questions)
      .window({ frame: [-Infinity, 0] }, { instruction: lastValue((q) => q.carry) })
      .select((q) => q.instruction)
      .toArray();

    expect(carried).toEqual(["picture", "picture", "", ""]);
  });
});

describe("concat", () => {
  test("joins the strings of the rows with a separator, skipping null and undefined", () => {
    const notes = [{ text: "a" }, { text: null }, { text: "b" }, { text: undefined }];

    const result = from(notes).agg({
      joined: concat((note) => note.text, ", "),
      glued: concat((note) => note.text),
    });

    expect(result).toEqual({ joined: "a, b", glued: "ab" });
    expectTypeOf(result).toEqualTypeOf<{ joined: string; glued: string }>();
  });

  test("is the empty string over no values", () => {
    expect(from(none).agg(concat((sale) => sale.item, "\n"))).toBe("");
  });

  test("takes strings only", () => {
    // @ts-expect-error price is a number
    concat((sale: Sale) => sale.price);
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

describe("recordUnsafe", () => {
  const shops = ["a", "b", "c", "d"] as const;
  type Shop = (typeof shops)[number];

  test("groups the rows by a key of a known domain, every key present, empty groups included", () => {
    const perShop = from(sales).agg(
      recordUnsafe(
        shops,
        (sale) => sale.shop as Shop,
        filter((sale) => sale.price !== null, count()),
      ),
    );

    expect(perShop).toEqual({ a: 2, b: 0, c: 1, d: 0 });
    expectTypeOf(perShop).toEqualTypeOf<Record<Shop, number>>();
    expect(from(none).agg(recordUnsafe(shops, (sale) => sale.shop as Shop, array()))).toEqual({
      a: [],
      b: [],
      c: [],
      d: [],
    });
  });

  test("throws on a key outside the domain", () => {
    expect(() =>
      from(sales).agg(recordUnsafe(["a", "b"], (sale) => sale.shop as "a" | "b", count())),
    ).toThrow('recordUnsafe: the key "c" is not in the domain "a", "b"');
  });

  test("a key of another type than the domain is a type error", () => {
    // @ts-expect-error a string key against a domain of shops
    recordUnsafe(shops, (sale: Sale) => sale.shop, count());
  });
});

describe("aggregates by column or dotted path", () => {
  type Order = {
    month: string;
    status: "paid" | "refunded";
    total: number | null;
    customer: { country: string; tier: number; note?: string | null } | null;
  };
  const orders: Order[] = [
    {
      month: "2026-01",
      status: "paid",
      total: 100,
      customer: { country: "UK", tier: 2, note: "vip" },
    },
    {
      month: "2026-01",
      status: "refunded",
      total: 20,
      customer: { country: "FI", tier: 1, note: null },
    },
    { month: "2026-02", status: "paid", total: null, customer: null },
  ];

  test("fold column names and dotted paths, treating absent intermediates as null", () => {
    const summary = from(orders).agg({
      total: sum("total"),
      avgTier: avg("customer.tier"),
      minTier: min("customer.tier"),
      maxCountry: max("customer.country"),
      lastNote: lastValue("customer.note"),
      countries: array("customer.country"),
      notes: concat("customer.note", ", "),
      paidTotal: filter((o) => o.status === "paid", sum("total")),
      doubled: derive(sum("total"), (n) => n * 2),
      byCountry: byKey("customer.country", sum("total")),
      byStatus: recordUnsafe(["paid", "refunded"], "status", sum("total")),
    });

    expect(summary).toEqual({
      total: 120,
      avgTier: 1.5,
      minTier: 1,
      maxCountry: "UK",
      lastNote: "vip",
      countries: ["UK", "FI", null],
      notes: "vip",
      paidTotal: 100,
      doubled: 240,
      byCountry: new Map<string | null, number>([
        ["UK", 100],
        ["FI", 20],
        [null, 0],
      ]),
      byStatus: { paid: 100, refunded: 20 },
    });
    expectTypeOf(summary).toEqualTypeOf<{
      total: number;
      avgTier: number | null;
      minTier: number | null;
      maxCountry: string | null;
      lastNote: string | null;
      countries: (string | null)[];
      notes: string;
      paidTotal: number;
      doubled: number;
      byCountry: Map<string | null, number>;
      byStatus: Record<"paid" | "refunded", number>;
    }>();
  });

  test("work inside groupBy().agg and as standalone reusable aggregates", () => {
    const rev = sum("total");
    const avgTier = avg("customer.tier");
    const notes = concat("customer.note", "/");

    const rows = from(orders)
      .groupBy("month")
      .agg({ rev, avgTier, notes, maxTier: max("customer.tier") })
      .toArray();

    expect(rows).toEqual([
      { month: "2026-01", rev: 120, avgTier: 1.5, notes: "vip", maxTier: 2 },
      { month: "2026-02", rev: 0, avgTier: null, notes: "", maxTier: null },
    ]);
    expectTypeOf(rows).toEqualTypeOf<
      {
        month: string;
        rev: number;
        avgTier: number | null;
        notes: string;
        maxTier: number | null;
      }[]
    >();
  });

  test("reject unknown paths and paths of incompatible value types", () => {
    // @ts-expect-error no such column
    from(orders).agg(sum("missing"));
    // @ts-expect-error no such nested property
    from(orders).agg(sum("customer.missing"));
    // @ts-expect-error string column is not a number
    from(orders).agg(sum("month"));
    // @ts-expect-error nested string is not a number
    from(orders).agg(avg("customer.country"));
    // @ts-expect-error object is not orderable
    from(orders).agg(min("customer"));
    // @ts-expect-error number is not a string
    from(orders).agg(concat("customer.tier"));
    expect(() =>
      // @ts-expect-error month is not in the status domain
      from(orders).agg(recordUnsafe(["paid", "refunded"], "month", count())),
    ).toThrow(RangeError);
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
