import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { entries, from, type Query } from "../src/index.ts";

describe("from", () => {
  test("a query over an array yields its elements in order", () => {
    const rows = from([3, 1, 2]).toArray();

    expect(rows).toEqual([3, 1, 2]);
    expectTypeOf(rows).toEqualTypeOf<number[]>();
  });

  test("a query over a string yields its characters, a string being an iterable", () => {
    const rows = from("ab").toArray();

    expect(rows).toEqual(["a", "b"]);
    expectTypeOf(rows).toEqualTypeOf<string[]>();
  });

  test("a query over a named source wraps every element in a row under that name", () => {
    const rows = from({ n: [1, 2] }).toArray();

    expect(rows).toEqual([{ n: 1 }, { n: 2 }]);
    expectTypeOf(rows).toEqualTypeOf<{ n: number }[]>();
  });

  test("a sources object with two aliases is rejected", () => {
    expect(() =>
      // @ts-expect-error a sources object has exactly one alias
      from({ a: [1], b: [2] }),
    ).toThrow("exactly one alias");
  });

  test("a sources object without an alias is rejected", () => {
    // @ts-expect-error a sources object has exactly one alias
    expect(() => from({})).toThrow("exactly one alias");
  });
});

describe("where", () => {
  test("keeps the rows the predicate accepts", () => {
    expect(
      from([1, 2, 3, 4])
        .where((n) => n % 2 === 0)
        .toArray(),
    ).toEqual([2, 4]);
  });

  test("a type guard narrows the row type", () => {
    const rows = from([{ name: "a" }, { name: null }])
      .where((row): row is { name: string } => row.name !== null)
      .toArray();

    expect(rows).toEqual([{ name: "a" }]);
    expectTypeOf(rows).toEqualTypeOf<{ name: string }[]>();
  });

  test("runs nothing until the query is iterated, and again on every iteration", () => {
    const seen: number[] = [];
    const query = from([1, 2]).where((n) => seen.push(n) > 0);
    expect(seen).toEqual([]);

    expect(query.toArray()).toEqual([1, 2]);
    expect(query.toArray()).toEqual([1, 2]);
    expect(seen).toEqual([1, 2, 1, 2]);
  });
});

describe("notNull", () => {
  type Question = { id: string | null; number?: number | null; text: string };
  const questions: Question[] = [
    { id: "a", number: 1, text: "x" },
    { id: null, number: 2, text: "y" },
    { id: "", text: "z" },
    { id: "b", number: null, text: "w" },
  ];

  test("drops the rows whose column is null or undefined, and narrows its type", () => {
    const rows = from(questions).notNull("id").toArray();

    expect(rows.map((row) => row.text)).toEqual(["x", "z", "w"]);
    expectTypeOf(rows).toEqualTypeOf<{ id: string; number?: number | null; text: string }[]>();
  });

  test("with several columns needs all of them present, an optional one included", () => {
    const rows = from(questions).notNull("id", "number").toArray();

    expect(rows).toEqual([{ id: "a", number: 1, text: "x" }]);
    expectTypeOf(rows).toEqualTypeOf<{ id: string; number: number; text: string }[]>();
  });

  test("a name that is not a column is a compile error", () => {
    // @ts-expect-error not a column of the rows
    from(questions).notNull("missing");
  });
});

describe("select", () => {
  test("maps every row to a new one", () => {
    const rows = from([{ a: 1, b: "x" }])
      .select(({ a, b }) => ({ sum: a + 1, b }))
      .toArray();

    expect(rows).toEqual([{ sum: 2, b: "x" }]);
    expectTypeOf(rows).toEqualTypeOf<{ sum: number; b: string }[]>();
  });

  test("reads a column or dotted path, returning null when a nested object is absent", () => {
    const rows: {
      id: number;
      customer: { country: string; meta?: { tier: string } | null } | null;
    }[] = [
      { id: 1, customer: { country: "UK", meta: { tier: "vip" } } },
      { id: 2, customer: { country: "FI", meta: null } },
      { id: 3, customer: null },
    ];

    const ids = from(rows).select("id").toArray();
    const countries = from(rows).select("customer.country").toArray();
    const tiers = from(rows).select("customer.meta.tier").toArray();

    expect(ids).toEqual([1, 2, 3]);
    expect(countries).toEqual(["UK", "FI", null]);
    expect(tiers).toEqual(["vip", null, null]);
    expectTypeOf(ids).toEqualTypeOf<number[]>();
    expectTypeOf(countries).toEqualTypeOf<(string | null)[]>();
    expectTypeOf(tiers).toEqualTypeOf<(string | null)[]>();
  });

  test("projects an object of columns from paths", () => {
    const rows: { id: number; customer: { country: string } | null }[] = [
      { id: 1, customer: { country: "UK" } },
      { id: 2, customer: null },
    ];

    const projected = from(rows).select({ id: "id", country: "customer.country" }).toArray();

    expect(projected).toEqual([
      { id: 1, country: "UK" },
      { id: 2, country: null },
    ]);
    expectTypeOf(projected).toEqualTypeOf<{ id: number; country: string | null }[]>();
  });

  test("prefers a literal dotted column over path traversal", () => {
    const rows = [{ "a.b": 1, a: { b: 2 } }];

    const values = from(rows).select("a.b").toArray();

    expect(values).toEqual([1]);
    expectTypeOf(values).toEqualTypeOf<number[]>();
  });

  test("rejects unknown columns or paths, and rejects traversing into arrays or Dates", () => {
    const rows = [{ id: 1, at: new Date(), tags: ["a"], customer: { name: "Ada" } }];

    // @ts-expect-error no such column
    from(rows).select("missing");
    // @ts-expect-error no such nested property
    from(rows).select("customer.missing");
    // @ts-expect-error cannot traverse into a Date
    from(rows).select("at.getTime");
    // @ts-expect-error cannot traverse into an array
    from(rows).select("tags.length");
    // @ts-expect-error no such nested property in projection
    from(rows).select({ bad: "customer.missing" });
  });
});

/** An endless re-iterable source of 0, 1, 2, … that records how many elements were pulled. */
function naturals() {
  const counter = { pulled: 0, closed: 0 };
  const source = {
    *[Symbol.iterator]() {
      try {
        for (let n = 0; ; n++) {
          counter.pulled++;
          yield n;
        }
      } finally {
        counter.closed++;
      }
    },
  };
  return { source, counter };
}

describe("limit", () => {
  test("keeps the first n rows and stops pulling from upstream", () => {
    const { source, counter } = naturals();

    expect(from(source).limit(3).toArray()).toEqual([0, 1, 2]);
    expect(counter).toEqual({ pulled: 3, closed: 1 });
  });

  test("limit(0) pulls nothing", () => {
    const { source, counter } = naturals();

    expect(from(source).limit(0).toArray()).toEqual([]);
    expect(counter.pulled).toBe(0);
  });

  test("rejects a negative or fractional count", () => {
    expect(() => from([1]).limit(-1)).toThrow(RangeError);
    expect(() => from([1]).limit(1.5)).toThrow(RangeError);
  });
});

describe("offset", () => {
  test("skips the first n rows", () => {
    expect(from([1, 2, 3, 4]).offset(1).limit(2).toArray()).toEqual([2, 3]);
    expect(from([1, 2]).offset(5).toArray()).toEqual([]);
  });

  test("rejects a negative or fractional count", () => {
    expect(() => from([1]).offset(-1)).toThrow(RangeError);
    expect(() => from([1]).offset(0.5)).toThrow(RangeError);
  });
});

describe("first", () => {
  test("is the first row, and pulls no more", () => {
    const { source, counter } = naturals();
    const row = from(source).first();

    expect(row).toBe(0);
    expect(counter).toEqual({ pulled: 1, closed: 1 });
    expectTypeOf(row).toEqualTypeOf<number | null>();
  });

  test("is null on an empty query", () => {
    expect(from<string>([]).first()).toBeNull();
  });

  test("firstUnsafe is the first row typed without null, and throws on an empty query", () => {
    const { source, counter } = naturals();
    const row = from(source).firstUnsafe();

    expect(row).toBe(0);
    expect(counter).toEqual({ pulled: 1, closed: 1 });
    expectTypeOf(row).toEqualTypeOf<number>();
    expect(() => from<string>([]).firstUnsafe()).toThrow(
      new RangeError("firstUnsafe: the query has no rows"),
    );
  });
});

describe("pipe", () => {
  /** A user-defined operator: the rows above a threshold of some column. */
  const above =
    <T>(min: number, column: (row: T) => number) =>
    (query: Query<T>) =>
      query.where((row) => column(row) > min);

  test("applies a user-defined operator without leaving the chain", () => {
    const rows = from([{ n: 1 }, { n: 5 }])
      .pipe(above(2, (row) => row.n))
      .toArray();

    expect(rows).toEqual([{ n: 5 }]);
    expectTypeOf(rows).toEqualTypeOf<{ n: number }[]>();
  });

  test("the row type reaches the operator's lambdas", () => {
    from([{ n: 1 }])
      // @ts-expect-error no such column
      .pipe(above(2, (row) => row.m));
  });

  test("returns whatever the operator returns", () => {
    expect(from([1, 2, 3]).pipe((query) => query.toArray().length)).toBe(3);
  });
});

describe("toMap", () => {
  const rows = [
    { id: "a", n: 1 },
    { id: "b", n: 2 },
    { id: "a", n: 3 },
  ];

  test("maps a key to its row; on a duplicate key the last row wins", () => {
    const map = from(rows).toMap((row) => row.id);

    expect([...map]).toEqual([
      ["a", { id: "a", n: 3 }],
      ["b", { id: "b", n: 2 }],
    ]);
    expectTypeOf(map).toEqualTypeOf<Map<string, { id: string; n: number }>>();
  });

  test("maps a key to a value of its row", () => {
    const map = from(rows).toMap(
      (row) => row.id,
      (row) => row.n,
    );

    expect([...map]).toEqual([
      ["a", 3],
      ["b", 2],
    ]);
    expectTypeOf(map).toEqualTypeOf<Map<string, number>>();
  });
  test("accepts column names and dotted paths for key and value", () => {
    const orders: { id: number; customer: { code: string } | null }[] = [
      { id: 1, customer: { code: "uk" } },
      { id: 2, customer: null },
    ];

    const byId = from(orders).toMap("id");
    const codeById = from(orders).toMap("id", "customer.code");
    const idByCode = from(orders).toMap("customer.code", (row) => row.id);

    expect(byId.get(1)).toBe(orders[0]);
    expect([...codeById]).toEqual([
      [1, "uk"],
      [2, null],
    ]);
    expect([...idByCode]).toEqual([
      ["uk", 1],
      [null, 2],
    ]);
    expectTypeOf(byId).toEqualTypeOf<
      Map<number, { id: number; customer: { code: string } | null }>
    >();
    expectTypeOf(codeById).toEqualTypeOf<Map<number, string | null>>();
    expectTypeOf(idByCode).toEqualTypeOf<Map<string | null, number>>();
    // @ts-expect-error no such path
    from(orders).toMap("customer.missing");
  });
});

describe("toRecord", () => {
  test("maps a key to a value; on a duplicate key the last row wins", () => {
    const record = from([
      { id: "a", n: 1 },
      { id: "a", n: 2 },
    ]).toRecord(
      (row) => row.id,
      (row) => row.n,
    );

    expect(record).toEqual({ a: 2 });
    expectTypeOf(record).toEqualTypeOf<Record<string, number>>();
  });

  test("maps a key to its row", () => {
    const record = from([{ id: "a" }]).toRecord((row) => row.id);

    expect(record).toEqual({ a: { id: "a" } });
    expectTypeOf(record).toEqualTypeOf<Record<string, { id: string }>>();
  });

  test("keys of a finite union may be missing, so they are optional", () => {
    const record = from([{ id: "a" as "a" | "b", n: 1 }]).toRecord(
      (row) => row.id,
      (row) => row.n,
    );

    expect(record).toEqual({ a: 1 });
    expectTypeOf(record).toEqualTypeOf<{ a?: number; b?: number }>();
  });

  test("accepts column names and dotted paths for key and value, rejecting non-PropertyKey keys", () => {
    const orders: { status: "paid" | "refunded"; customer: { id: number; name: string } }[] = [
      { status: "paid", customer: { id: 1, name: "Ada" } },
    ];

    const byStatus = from(orders).toRecord("status", "customer.name");
    const byCustomer = from(orders).toRecord("customer.id");

    expect(byStatus).toEqual({ paid: "Ada" });
    expect(byCustomer).toEqual({ 1: orders[0] });
    expectTypeOf(byStatus).toEqualTypeOf<{ paid?: string; refunded?: string }>();
    expectTypeOf(byCustomer).toEqualTypeOf<
      Record<number, { status: "paid" | "refunded"; customer: { id: number; name: string } }>
    >();
    // @ts-expect-error an object path is not a PropertyKey
    from(orders).toRecord("customer");
  });

  test("a key named __proto__ is an ordinary key", () => {
    const record = from(["__proto__"]).toRecord((key) => key);

    expect(Object.keys(record)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
  });
});

describe("Query", () => {
  test("a query of rows with more columns can be passed where fewer are expected", () => {
    const wide = from([{ id: 1, name: "a" }]);
    const narrow: Query<{ id: number }> = wide;
    const literal: Query<{ id: number | string }> = from([{ id: 1 as const }]);

    expect([...narrow, ...literal]).toEqual([{ id: 1, name: "a" }, { id: 1 }]);
  });
});

describe("entries", () => {
  test("gives the entries of a Map as rows { key, value }, keeping the key type", () => {
    const map = new Map<"a" | "b", number>([
      ["a", 1],
      ["b", 2],
    ]);
    const rows = from(entries(map)).toArray();

    expect(rows).toEqual([
      { key: "a", value: 1 },
      { key: "b", value: 2 },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ key: "a" | "b"; value: number }[]>();
  });

  test("gives the own enumerable string-keyed properties of a plain object", () => {
    const counts: Record<"x" | "y", number> = { x: 1, y: 2 };
    const rows = from(entries(counts)).toArray();

    expect(rows).toEqual([
      { key: "x", value: 1 },
      { key: "y", value: 2 },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ key: "x" | "y"; value: number }[]>();
  });

  test("can be iterated again, and reads the current contents every time", () => {
    const map = new Map([["a", 1]]);
    const query = from(entries(map)).select((row) => row.key);

    expect(query.toArray()).toEqual(["a"]);
    map.set("b", 2);
    expect(query.toArray()).toEqual(["a", "b"]);
  });
});
