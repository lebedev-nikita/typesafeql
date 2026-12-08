import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { count, from } from "../src/index.ts";

type User = { id: number; name: string };
type Order = { userId: number; item: string };

const users: User[] = [
  { id: 1, name: "Ann" },
  { id: 2, name: "Bob" },
  { id: 3, name: "Cid" },
];
const orders: Order[] = [
  { userId: 1, item: "pen" },
  { userId: 3, item: "ink" },
  { userId: 1, item: "cup" },
  { userId: 4, item: "map" },
];

describe("join", () => {
  test("on two keys, pairs every row with each matching row under the alias", () => {
    const rows = from(users)
      .join(
        { order: orders },
        (user) => user.id,
        (order) => order.userId,
      )
      .select(({ name, order }) => `${name}: ${order.item}`)
      .toArray();

    expect(rows).toEqual(["Ann: pen", "Ann: cup", "Cid: ink"]);
  });

  test("adds one column named by the alias, holding the other row", () => {
    const rows = from(users)
      .join(
        { order: orders },
        (user) => user.id,
        (order) => order.userId,
      )
      .toArray();

    expect(rows[0]).toEqual({ id: 1, name: "Ann", order: { userId: 1, item: "pen" } });
    expectTypeOf(rows).toEqualTypeOf<{ id: number; name: string; order: Order }[]>();
  });

  test("keys of types that cannot match are a type error", () => {
    from(users).join(
      { order: orders },
      (user) => user.name,
      // @ts-expect-error a number key against a string key
      (order) => order.userId,
    );
    from(users).join(
      { order: orders },
      (user) => [user.id, user.name],
      // @ts-expect-error a key of one part against a key of two
      (order) => [order.userId],
    );
  });

  test("a key of a literal union joins a key of its base type, on either side", () => {
    const sizes = [{ size: "s" as "s" | "m" }];
    const labels = [{ code: "s", label: "small" }];

    expect(
      from(sizes)
        .join(
          { label: labels },
          (row) => row.size,
          (row) => row.code,
        )
        .toArray(),
    ).toEqual([{ size: "s", label: { code: "s", label: "small" } }]);
    from(labels).join(
      { size: sizes },
      (row) => row.code,
      (row) => row.size,
    );
  });

  test("composite keys compare part by part, structurally", () => {
    const lines = [
      { day: 1, shop: "a", total: 10 },
      { day: 1, shop: "b", total: 20 },
    ];
    const targets = [
      { day: 1, shop: "b", goal: 15 },
      { day: 2, shop: "a", goal: 5 },
    ];

    const rows = from(lines)
      .join(
        { target: targets },
        (line) => [line.day, line.shop],
        (target) => [target.day, target.shop],
      )
      .select((row) => [row.shop, row.target.goal])
      .toArray();

    expect(rows).toEqual([["b", 15]]);
  });

  test("null and undefined keys match like any other value, unlike SQL NULL", () => {
    const left = [{ k: null }, { k: undefined }, { k: "0" }];
    const right = [{ k: undefined }, { k: null }, { k: "null" }];

    const rows = from(left)
      .join(
        { other: right },
        (row) => row.k,
        (row) => row.k,
      )
      .toArray();

    expect(rows).toEqual([
      { k: null, other: { k: null } },
      { k: undefined, other: { k: undefined } },
    ]);
  });

  test("on a predicate of both rows, pairs every row with each row it accepts", () => {
    type Span = { id: string; start: number; end: number };
    const fragments: Span[] = [
      { id: "f1", start: 1, end: 4 },
      { id: "f2", start: 12, end: 15 },
      { id: "f3", start: 8, end: 12 },
    ];
    const questions: Span[] = [
      { id: "q1", start: 0, end: 10 },
      { id: "q2", start: 10, end: 20 },
      { id: "q3", start: 0, end: 20 },
    ];

    const rows = from(fragments)
      .join(
        { question: questions },
        (fragment, question) => fragment.start >= question.start && fragment.end <= question.end,
      )
      .toArray();

    expect(rows.map((row) => [row.id, row.question.id])).toEqual([
      ["f1", "q1"],
      ["f1", "q3"],
      ["f2", "q2"],
      ["f2", "q3"],
      ["f3", "q3"],
    ]);
    expectTypeOf(rows).toEqualTypeOf<
      { id: string; start: number; end: number; question: Span }[]
    >();
  });

  test("a predicate sees the other row's type", () => {
    from(users).join(
      { order: orders },
      // @ts-expect-error no such column on the right side
      (user, order) => user.id === order.user,
    );
  });

  test("one key selector alone is rejected, not taken for a predicate that accepts every row", () => {
    const message = "join predicate takes both rows";
    // @ts-expect-error a predicate takes both rows
    expect(() => from(users).join({ order: orders }, (user) => user.id)).toThrow(message);
    // @ts-expect-error a predicate takes both rows
    expect(() => from(users).leftJoin({ order: orders }, (user) => user.id)).toThrow(message);
    // @ts-expect-error a predicate takes both rows
    expect(() => from(users).joinMany({ orders }, (user) => user.id)).toThrow(message);
    // @ts-expect-error a predicate takes both rows
    expect(() => from(users).semiJoin(orders, (user) => user.id)).toThrow(message);
    // @ts-expect-error a predicate takes both rows
    expect(() => from(users).antiJoin(orders, (user) => user.id)).toThrow(message);
  });

  test("a predicate declared elsewhere, or taking its rows as rest arguments, still joins", () => {
    const sameUser = (user: User, order: Order) => user.id === order.userId;
    const anything = (...rows: unknown[]) => rows.length === 2;

    expect(from(users).join({ order: orders }, sameUser).toArray()).toHaveLength(3);
    expect(from(users).semiJoin(orders, anything).toArray()).toHaveLength(3);
  });

  test("an alias that is already a column of the row is rejected", () => {
    // Without the annotations the lambdas lose their types too: the error is on the first argument.
    const query = from(users).join(
      // @ts-expect-error the alias is already a column
      { name: orders },
      (user: User) => user.id,
      (order: Order) => order.userId,
    );

    expect(() => query.toArray()).toThrow('The alias "name" is already a column of the row');
  });

  test("a sources object with two aliases is rejected", () => {
    expect(() =>
      from(users).join(
        { order: orders, other: orders },
        (user) => user.id,
        // @ts-expect-error a sources object needs exactly one alias
        (order) => order.userId,
      ),
    ).toThrow("exactly one alias");
  });

  test("rows that are not objects cannot take a column; naming the source gives them one", () => {
    // @ts-expect-error a number row has no columns
    const query = from([1, 4]).join(
      { order: orders },
      (id: number) => id,
      (order: Order) => order.userId,
    );

    expect(() => query.toArray()).toThrow("from({ alias: source })");
    expect(
      from({ id: [1, 4] })
        .join(
          { order: orders },
          ({ id }) => id,
          (order) => order.userId,
        )
        .toArray(),
    ).toHaveLength(3);
  });

  test("array rows, as the entries of a Map, cannot take a column either", () => {
    const names = new Map([[1, "Ann"]]);
    const query = from(names).join(
      { order: orders },
      ([id]) => id,
      (order) => order.userId,
    );

    expect(() => query.toArray()).toThrow("from({ alias: source })");
    expect(() => from(names).window({}, { n: count() }).toArray()).toThrow(
      "from({ alias: source })",
    );
  });

  test("streams the left side and reads the right side once per run", () => {
    let runs = 0;
    const right = {
      *[Symbol.iterator]() {
        runs++;
        yield* orders;
      },
    };
    const left = {
      *[Symbol.iterator]() {
        for (let id = 1; ; id++) yield { id };
      },
    };
    const query = from(left)
      .join(
        { order: right },
        (row) => row.id,
        (order) => order.userId,
      )
      .limit(3);

    expect(query.toArray().map((row) => row.order.item)).toEqual(["pen", "cup", "ink"]);
    expect(query.toArray()).toHaveLength(3);
    expect(runs).toBe(2);
  });
});

describe("leftJoin", () => {
  test("keeps a row without a match, with null under the alias", () => {
    const rows = from(users)
      .leftJoin(
        { order: orders },
        (user) => user.id,
        (order) => order.userId,
      )
      .toArray();

    expect(rows.map((row) => [row.name, row.order?.item ?? null])).toEqual([
      ["Ann", "pen"],
      ["Ann", "cup"],
      ["Bob", null],
      ["Cid", "ink"],
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ id: number; name: string; order: Order | null }[]>();
  });

  test("works on a predicate too", () => {
    const rows = from({ user: users })
      .leftJoin({ order: orders }, ({ user }, order) => order.userId === user.id + 1)
      .select(({ user, order }) => [user.name, order?.item ?? null])
      .toArray();

    expect(rows).toEqual([
      ["Ann", null],
      ["Bob", "ink"],
      ["Cid", "map"],
    ]);
  });
});

describe("joinMany", () => {
  test("gives every row the array of its matches, empty when there are none", () => {
    const rows = from(users)
      .joinMany(
        { orders },
        (user) => user.id,
        (order) => order.userId,
      )
      .toArray();

    expect(rows.map((row) => [row.name, row.orders.map((order) => order.item)])).toEqual([
      ["Ann", ["pen", "cup"]],
      ["Bob", []],
      ["Cid", ["ink"]],
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ id: number; name: string; orders: Order[] }[]>();
  });

  test("rows with equal keys get arrays of their own", () => {
    const rows = from([{ id: 1 }, { id: 1 }])
      .joinMany(
        { orders },
        (row) => row.id,
        (order) => order.userId,
      )
      .toArray();

    rows[0]!.orders.pop();
    expect(rows[1]!.orders).toHaveLength(2);
  });

  test("works on a predicate too", () => {
    const rows = from(users)
      .joinMany({ orders }, (user, order) => order.userId > user.id)
      .select((row) => row.orders.length)
      .toArray();

    expect(rows).toEqual([2, 2, 1]);
  });
});

describe("joinOne", () => {
  const products = [
    { id: 1, name: "pen" },
    { id: 2, name: "ink" },
    { id: 2, name: "cup" },
  ];

  test("gives every row once: its match when there is one, null for none or several", () => {
    const rows = from([{ productId: 1 }, { productId: 2 }, { productId: 9 }])
      .joinOne(
        { product: products },
        (line) => line.productId,
        (product) => product.id,
      )
      .toArray();

    expect(rows).toEqual([
      { productId: 1, product: { id: 1, name: "pen" } },
      { productId: 2, product: null },
      { productId: 9, product: null },
    ]);
    expectTypeOf(rows).toEqualTypeOf<
      { productId: number; product: { id: number; name: string } | null }[]
    >();
  });
});

describe("joinOneUnsafe", () => {
  const products = [
    { id: 1, name: "pen" },
    { id: 2, name: "ink" },
  ];

  test("gives every row its one match under the alias, typed without null", () => {
    const rows = from([{ productId: 2 }, { productId: 1 }])
      .joinOneUnsafe(
        { product: products },
        (line) => line.productId,
        (product) => product.id,
      )
      .toArray();

    expect(rows).toEqual([
      { productId: 2, product: { id: 2, name: "ink" } },
      { productId: 1, product: { id: 1, name: "pen" } },
    ]);
    expectTypeOf(rows).toEqualTypeOf<
      { productId: number; product: { id: number; name: string } }[]
    >();
  });

  test("throws on a row without a match, naming the alias and the key", () => {
    const query = from([{ productId: 1 }, { productId: 9 }]).joinOneUnsafe(
      { product: products },
      (line) => line.productId,
      (product) => product.id,
    );

    expect(() => query.toArray()).toThrow(
      new RangeError('joinOneUnsafe: 0 rows of "product" match the key 9, exactly one is needed'),
    );
  });

  test("throws on a row with several matches", () => {
    const query = from([{ productId: 1 }]).joinOneUnsafe(
      { product: [...products, { id: 1, name: "cup" }] },
      (line) => line.productId,
      (product) => product.id,
    );

    expect(() => query.toArray()).toThrow(
      new RangeError('joinOneUnsafe: 2 rows of "product" match the key 1, exactly one is needed'),
    );
  });

  test("works on a predicate too, and streams up to the failing row", () => {
    const seen: number[] = [];
    const query = from([1, 5, 2])
      .select((n) => ({ n }))
      .joinOneUnsafe({ product: products }, (row, product) => product.id === row.n)
      .select((row) => seen.push(row.n));

    expect(() => query.toArray()).toThrow(
      new RangeError('joinOneUnsafe: 0 rows of "product" match a row, exactly one is needed'),
    );
    expect(seen).toEqual([1]);
  });
});

describe("zip", () => {
  const first = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const second = [{ mark: "a" }, { mark: "b" }, { mark: "c" }];

  test("pairs every row with the element at the same position, under the alias", () => {
    const rows = from(first).zip({ reading: second }).toArray();

    expect(rows).toEqual([
      { id: 1, reading: { mark: "a" } },
      { id: 2, reading: { mark: "b" } },
      { id: 3, reading: { mark: "c" } },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ id: number; reading: { mark: string } | null }[]>();
  });

  test("keeps every row, with null once the source has run out", () => {
    const rows = from(first)
      .zip({ reading: second.slice(0, 1) })
      .toArray();

    expect(rows.map((row) => row.reading?.mark ?? null)).toEqual(["a", null, null]);
  });

  test("ignores the elements of a longer source", () => {
    expect(from(first.slice(0, 1)).zip({ reading: second }).toArray()).toEqual([
      { id: 1, reading: { mark: "a" } },
    ]);
  });

  test("streams both sides, reading the source no further than the rows need", () => {
    function* endless() {
      for (let n = 0; ; n++) yield { n };
    }
    const rows = from(first)
      .zip({ count: { [Symbol.iterator]: endless } })
      .limit(2);

    expect(rows.toArray()).toEqual([
      { id: 1, count: { n: 0 } },
      { id: 2, count: { n: 1 } },
    ]);
  });

  test("rejects an alias that is already a column", () => {
    // @ts-expect-error the alias "id" is already a column of the row
    from(first).zip({ id: second });
  });
});

describe("zipUnsafe", () => {
  const first = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const second = [{ mark: "a" }, { mark: "b" }, { mark: "c" }];

  test("pairs rows and elements typed without null", () => {
    const rows = from(first).zipUnsafe({ reading: second }).toArray();

    expect(rows.map((row) => row.reading.mark)).toEqual(["a", "b", "c"]);
    expectTypeOf(rows).toEqualTypeOf<{ id: number; reading: { mark: string } }[]>();
  });

  test("throws when the lengths differ, either way", () => {
    expect(() =>
      from(first)
        .zipUnsafe({ reading: second.slice(0, 2) })
        .toArray(),
    ).toThrow(
      new RangeError('zipUnsafe: "reading" ran out after 2 elements, before the rows of the query'),
    );
    expect(() => from(first.slice(0, 2)).zipUnsafe({ reading: second }).toArray()).toThrow(
      new RangeError('zipUnsafe: "reading" has more elements than the 2 rows of the query'),
    );
  });
});

describe("semiJoin and antiJoin", () => {
  test("keep the rows that have a match, or that have none, unchanged", () => {
    const buyers = from(users).semiJoin(
      orders,
      (user) => user.id,
      (order) => order.userId,
    );
    const others = from(users).antiJoin(
      orders,
      (user) => user.id,
      (order) => order.userId,
    );

    expect(buyers.toArray()).toEqual([users[0], users[2]]);
    expect(buyers.first()).toBe(users[0]);
    expect(others.toArray()).toEqual([users[1]]);
    expectTypeOf(buyers.toArray()).toEqualTypeOf<User[]>();
    expectTypeOf(others.toArray()).toEqualTypeOf<User[]>();
  });

  test("work on a predicate, stopping at the first match", () => {
    let calls = 0;
    const big = (user: User, order: Order) => {
      calls++;
      return order.userId >= user.id;
    };

    expect(from(users).semiJoin(orders, big).toArray()).toEqual(users);
    // 1 + 2 + 2 calls rather than 3 × 4: each user stops at its first match.
    expect(calls).toBe(5);
    expect(
      from(users)
        .antiJoin(orders, (user, order) => order.userId === user.id + 2)
        .toArray(),
    ).toEqual([users[2]]);
  });

  test("work on rows that are not objects, and check the key types", () => {
    expect(
      from([1, 2, 3])
        .semiJoin(
          [2, 3, 4],
          (n) => n,
          (m) => m,
        )
        .toArray(),
    ).toEqual([2, 3]);
    from([1]).antiJoin(
      ["1"],
      (n) => n,
      // @ts-expect-error a string key against a number key
      (s) => s,
    );
  });
});

describe("crossJoin", () => {
  test("pairs every row with every element of a source", () => {
    const sizes = ["s", "m"] as const;
    const rows = from([{ color: "red" }, { color: "blue" }])
      .crossJoin({ size: sizes })
      .toArray();

    expect(rows).toEqual([
      { color: "red", size: "s" },
      { color: "red", size: "m" },
      { color: "blue", size: "s" },
      { color: "blue", size: "m" },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ color: string; size: "s" | "m" }[]>();
  });

  test("a function of the row gives each row a source of its own, as CROSS JOIN LATERAL", () => {
    const rows = from([
      { id: 1, tags: ["a", "b"] },
      { id: 2, tags: [] },
    ])
      .crossJoin({ tag: (row) => row.tags })
      .select(({ id, tag }) => `${id}${tag}`)
      .toArray();

    expect(rows).toEqual(["1a", "1b"]);
    expectTypeOf(rows).toEqualTypeOf<string[]>();
  });

  test("reads a plain source once per run, however many rows there are", () => {
    let reads = 0;
    const source = {
      *[Symbol.iterator]() {
        reads++;
        yield* [1, 2];
      },
    };

    expect(
      from({ n: [1, 2, 3] })
        .crossJoin({ m: source })
        .toArray(),
    ).toHaveLength(6);
    expect(reads).toBe(1);
  });

  test("streams: an endless query of rows stops at a limit", () => {
    const endless = {
      *[Symbol.iterator]() {
        for (let n = 0; ; n++) yield { n };
      },
    };

    expect(
      from(endless)
        .crossJoin({ m: (row) => [row.n, row.n] })
        .limit(3)
        .toArray(),
    ).toEqual([
      { n: 0, m: 0 },
      { n: 0, m: 0 },
      { n: 1, m: 1 },
    ]);
  });

  test("rejects an alias that is already a column", () => {
    // @ts-expect-error the alias is already a column
    const query = from([{ id: 1 }]).crossJoin({ id: [1] });

    expect(() => query.toArray()).toThrow('The alias "id" is already a column of the row');
  });
});

describe("select in joinMany, joinOne and joinOneUnsafe", () => {
  const quotes = [
    { place: 1, quote: "a" },
    { place: 2, quote: "b" },
    { place: 1, quote: "c" },
  ];
  const notes = [
    { place: 1, text: "first" },
    { place: 3, text: "third" },
  ];
  const places = [{ place: 1 }, { place: 2 }, { place: 3 }];

  test("joinMany gives each row the selected value of every match", () => {
    const rows = from(places)
      .joinMany({ quotes }, "place", { select: (q) => q.quote })
      .toArray();

    expect(rows).toEqual([
      { place: 1, quotes: ["a", "c"] },
      { place: 2, quotes: ["b"] },
      { place: 3, quotes: [] },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ place: number; quotes: string[] }[]>();
  });

  test("joinOne gives the selected value of the one match, or null", () => {
    const rows = from(places)
      .joinOne({ note: notes }, "place", { select: (n) => n.text })
      .toArray();

    expect(rows).toEqual([
      { place: 1, note: "first" },
      { place: 2, note: null },
      { place: 3, note: "third" },
    ]);
    expectTypeOf(rows).toEqualTypeOf<{ place: number; note: string | null }[]>();
  });

  test("joinOneUnsafe gives the selected value, typed without null", () => {
    const rows = from([{ place: 3 }])
      .joinOneUnsafe({ note: notes }, "place", { select: (n) => n.text.length })
      .toArray();

    expect(rows).toEqual([{ place: 3, note: 5 }]);
    expectTypeOf(rows).toEqualTypeOf<{ place: number; note: number }[]>();
  });

  test("works with key selectors and with a predicate too", () => {
    const byKeys = from(places)
      .joinMany(
        { quotes },
        (p) => p.place,
        (q) => q.place,
        { select: (q) => q.quote },
      )
      .select((p) => p.quotes)
      .toArray();
    const byPredicate = from(places)
      .joinOne({ note: notes }, (p, n) => n.place === p.place, { select: (n) => n.text })
      .select((p) => p.note)
      .toArray();

    expect(byKeys).toEqual([["a", "c"], ["b"], []]);
    expect(byPredicate).toEqual(["first", null, "third"]);
    expectTypeOf(byKeys).toEqualTypeOf<string[][]>();
    expectTypeOf(byPredicate).toEqualTypeOf<(string | null)[]>();
  });

  test("a predicate of one row is still rejected when options follow it", () => {
    expect(() =>
      // @ts-expect-error a join predicate takes both rows
      from(places).joinOne({ note: notes }, (p) => p.place, { select: (n) => n.text }),
    ).toThrow(TypeError);
  });
});
