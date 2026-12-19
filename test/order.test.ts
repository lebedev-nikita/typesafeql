import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { asc, count, desc, first, from } from "../src/index.ts";

describe("orderBy", () => {
  test("sorts numbers numerically, ascending with asc", () => {
    const rows = from([{ n: 10 }, { n: 9 }, { n: 2 }])
      .orderBy(asc((row) => row.n))
      .toArray();

    expect(rows).toEqual([{ n: 2 }, { n: 9 }, { n: 10 }]);
    expectTypeOf(rows).toEqualTypeOf<{ n: number }[]>();
  });

  test("sorts by later keys within equal earlier ones, keeping the input order of ties", () => {
    const rows = from([
      { group: "a", n: 1, id: 1 },
      { group: "b", n: 2, id: 2 },
      { group: "a", n: 3, id: 3 },
      { group: "b", n: 2, id: 4 },
      { group: "a", n: 1, id: 5 },
    ])
      .orderBy(
        asc((row) => row.group),
        desc((row) => row.n),
      )
      .select((row) => row.id)
      .toArray();

    expect(rows).toEqual([3, 1, 5, 2, 4]);
  });

  test("null and undefined sort last, ascending and descending alike", () => {
    const values = [2, null, 1, undefined, 3];

    expect(
      from(values)
        .orderBy(asc((n) => n))
        .toArray(),
    ).toEqual([1, 2, 3, null, undefined]);
    expect(
      from(values)
        .orderBy(desc((n) => n))
        .toArray(),
    ).toEqual([3, 2, 1, null, undefined]);
  });

  test("strings compare by UTF-16 code unit, not by locale", () => {
    expect(
      from(["b", "é", "a", "B"])
        .orderBy(asc((s) => s))
        .toArray(),
    ).toEqual(["B", "a", "b", "é"]);
  });

  test("dates compare by time, bigints numerically, false before true", () => {
    const day = (d: number) => new Date(Date.UTC(2026, 0, d));

    expect(
      from([day(3), day(1), day(2)])
        .orderBy(asc((d) => d))
        .toArray(),
    ).toEqual([day(1), day(2), day(3)]);
    expect(
      from([10n, 9n, 2n])
        .orderBy(asc((n) => n))
        .toArray(),
    ).toEqual([2n, 9n, 10n]);
    expect(
      from([true, false, true])
        .orderBy(asc((b) => b))
        .toArray(),
    ).toEqual([false, true, true]);
  });

  test("NaN sorts after every other number", () => {
    expect(
      from([2, Number.NaN, 1, -Infinity])
        .orderBy(asc((n) => n))
        .toArray(),
    ).toEqual([-Infinity, 1, 2, Number.NaN]);
  });

  test("keys of different types sort by type: booleans, numbers, strings, dates", () => {
    const date = new Date(0);
    expect(
      from(["a", date, 2, true, 1n, 3])
        .orderBy(asc((v) => v))
        .toArray(),
    ).toEqual([true, 1n, 2, 3, "a", date]);
  });

  test("a key that is not orderable is a type error", () => {
    // @ts-expect-error an object is not an orderable key
    from([{ at: { x: 1 } }]).orderBy(asc((row) => row.at));
  });

  test("sorts by column names, each with its direction written out", () => {
    const rows = from([
      { group: "b", n: 2, id: 1 },
      { group: "a", n: 1, id: 2 },
      { group: "a", n: 3, id: 3 },
      { group: "b", n: 2, id: 4 },
    ])
      .orderBy(asc("group"), desc("n"))
      .select((row) => row.id)
      .toArray();

    expect(rows).toEqual([3, 2, 1, 4]);
  });

  test("asc takes a selector too, the same as a bare one", () => {
    const rows = from([{ n: 3 }, { n: 1 }, { n: 2 }])
      .orderBy(asc((row) => row.n))
      .toArray();

    expect(rows).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
  });

  test("a column may be optional, its absent values sorting last", () => {
    const rows: { id: number; at?: number }[] = [{ id: 1 }, { id: 2, at: 5 }, { id: 3, at: 4 }];

    expect(
      from(rows)
        .orderBy(asc("at"))
        .select((row) => row.id)
        .toArray(),
    ).toEqual([3, 2, 1]);
  });

  test("a column the rows lack, or one that is not orderable, is a type error", () => {
    // @ts-expect-error the rows have no column "missing"
    from([{ n: 1 }]).orderBy(desc("missing"));
    // @ts-expect-error an object is not an orderable key
    from([{ at: { x: 1 } }]).orderBy(asc("at"));
  });

  test("sorts by dotted paths, sorting rows with absent intermediates last in both directions", () => {
    const rows: { id: number; customer: { tier: number; meta: { tag: string } } | null }[] = [
      { id: 1, customer: { tier: 2, meta: { tag: "b" } } },
      { id: 2, customer: null },
      { id: 3, customer: { tier: 1, meta: { tag: "a" } } },
    ];
    const byTier = desc("customer.tier");

    expect(from(rows).orderBy(asc("customer.tier")).select("id").toArray()).toEqual([3, 1, 2]);
    expect(from(rows).orderBy(byTier).select("id").toArray()).toEqual([1, 3, 2]);
    expect(from(rows).agg(first(desc("customer.tier")))?.id).toBe(1);
    // @ts-expect-error no such nested property
    from(rows).orderBy(asc("customer.missing"));
    // @ts-expect-error nested object is not orderable
    from(rows).orderBy(desc("customer.meta"));
  });

  test("a bare column name needs its direction: a type error, and a TypeError when run", () => {
    // @ts-expect-error write asc("n") or desc("n")
    expect(() => from([{ n: 1 }]).orderBy("n")).toThrow(
      new TypeError('Sort by asc("n") or desc("n"): a bare column name has no direction'),
    );
  });

  test("a bare selector needs its direction too: a type error, and a TypeError when built", () => {
    const error = new TypeError(
      "Sort by asc(selector) or desc(selector): a bare selector has no direction",
    );

    // @ts-expect-error write asc((row) => row.n)
    expect(() => from([{ n: 1 }]).orderBy((row) => row.n)).toThrow(error);
    expect(() =>
      // @ts-expect-error write asc((row) => row.n)
      from([{ n: 1 }]).window({ orderBy: (row) => row.n }, { all: count() }),
    ).toThrow(error);
    // @ts-expect-error write asc((row) => row.n)
    expect(() => first((row: { n: number }) => row.n)).toThrow(error);
  });
});
