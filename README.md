<img src="assets/icon.svg" width="64" height="64" alt="">

# TypesafeQL

TypesafeQL brings SQL's joins, grouping, aggregates and window functions to in-memory arrays,
iterables and objects. Every row and result type is inferred from your data, so a misspelt column
or a join on keys of different types is a compile error. Queries are lazy method chains over
iterables; there are no query strings and no runtime dependencies.

```sh
npm install typesafeql
# or
bun add typesafeql
```

It needs TypeScript 5.4 or later and an ES2022 runtime (Node.js 16.11+, Bun, Deno, current
browsers). It ships as an ES module.

## Why

Monthly revenue per country takes a join, a composite group key and several totals. The examples
in this README use this data:

```ts setup
type Customer = { id: number; name: string; country: string };
type Order = {
  id: number;
  customerId: number;
  month: string;
  total: number;
  status: "paid" | "refunded";
};

const customers: Customer[] = [
  { id: 1, name: "Ada", country: "UK" },
  { id: 2, name: "Linus", country: "FI" },
  { id: 3, name: "Grace", country: "US" },
  { id: 4, name: "Edsger", country: "NL" },
];
const orders: Order[] = [
  { id: 101, customerId: 1, month: "2026-01", total: 120, status: "paid" },
  { id: 102, customerId: 2, month: "2026-01", total: 80, status: "paid" },
  { id: 103, customerId: 1, month: "2026-02", total: 30, status: "refunded" },
  { id: 104, customerId: 3, month: "2026-02", total: 50, status: "paid" },
  { id: 105, customerId: 1, month: "2026-02", total: 45, status: "paid" },
  { id: 106, customerId: 2, month: "2026-02", total: 50, status: "paid" },
];
```

With `Map`s and loops:

```ts
type Row = { country: string; month: string; orders: number; revenue: number; largest: number };

const customerById = new Map(customers.map((c) => [c.id, c]));
const groups = new Map<string, Row>();
for (const order of orders) {
  const customer = customerById.get(order.customerId);
  if (customer === undefined) continue;
  const key = `${customer.country}|${order.month}`;
  let group = groups.get(key);
  if (group === undefined) {
    group = { country: customer.country, month: order.month, orders: 0, revenue: 0, largest: 0 };
    groups.set(key, group);
  }
  group.orders += 1;
  group.revenue += order.total;
  group.largest = Math.max(group.largest, order.total);
}
const report = [...groups.values()].sort(
  (a, b) => a.month.localeCompare(b.month) || b.revenue - a.revenue,
);

console.log(report);
// [
//   { country: "UK", month: "2026-01", orders: 1, revenue: 120, largest: 120 },
//   { country: "FI", month: "2026-01", orders: 1, revenue: 80, largest: 80 },
//   { country: "UK", month: "2026-02", orders: 2, revenue: 75, largest: 45 },
//   { country: "US", month: "2026-02", orders: 1, revenue: 50, largest: 50 },
//   { country: "FI", month: "2026-02", orders: 1, revenue: 50, largest: 50 },
// ]
```

With TypesafeQL:

```ts
import { asc, count, desc, from, max, sum } from "typesafeql";

const report = from(orders)
  .join({ customer: customers }, { customerId: "id" })
  .groupBy({ country: "customer.country", month: "month" })
  .agg({ orders: count(), revenue: sum("total"), largest: max("total") })
  .orderBy(asc("month"), desc("revenue"))
  .toArray();

console.log(report);
// [
//   { country: "UK", month: "2026-01", orders: 1, revenue: 120, largest: 120 },
//   { country: "FI", month: "2026-01", orders: 1, revenue: 80, largest: 80 },
//   { country: "UK", month: "2026-02", orders: 2, revenue: 75, largest: 45 },
//   { country: "US", month: "2026-02", orders: 1, revenue: 50, largest: 50 },
//   { country: "FI", month: "2026-02", orders: 1, revenue: 50, largest: 50 },
// ]
```

The second version states the join, the group key and each total once, with no row type written
by hand: `report` is inferred as
`{ country: string; month: string; orders: number; revenue: number; largest: number | null }[]`.
Another total is one more entry in `agg`, not a field, an initial value and an update.

## When to use it

TypesafeQL is worth it for:

- matching rows of two or more collections by key or condition when the result combines them,
  especially left and full joins, composite keys and one-to-many nesting;
- grouping with aggregates beyond a bare grouping: several totals in one pass, counters per group,
  nested breakdowns such as a `Map` of records of counts;
- diffing two collections into added, removed and changed;
- per-group ranking, top-N with ties, running totals, the previous or next row;
- any pipeline chaining two or more of these.

Plain JavaScript is enough for:

- a single `map`, `filter`, `sort`, `find` or `reduce`;
- one `Object.groupBy` or `Map.groupBy` without aggregates;
- one lookup in a `Map`;
- one search on a range, an offset or membership in an array, or a split of one collection over a
  list of keys, with nothing else relational around it;
- asynchronous streams: materialise them into an array first;
- data that lives in a database: query it there;
- domain algorithms that are not a change of data shape;
- hot paths where a hand-written loop over large data matters.

## Guide

### Sources

`from` starts a query over any iterable: an array, a `Set`, a `Map` (its rows are `[key, value]`
pairs), a generator, another query. `entries` turns a `Map` or a plain object into rows
`{ key, value }`. A sources object with one alias, `from({ order: orders })`, wraps every element
in a row `{ order }` instead; use it to join named sources from the start, and for elements that
are not objects.

```ts
import { entries, from } from "typesafeql";

const stock = new Map([
  ["apple", 3],
  ["pear", 0],
]);
console.log(
  from(entries(stock))
    .where((e) => e.value > 0)
    .select("key")
    .toArray(),
); // ["apple"]

console.log(from({ order: orders }).first());
// { order: { id: 101, customerId: 1, month: "2026-01", total: 120, status: "paid" } }
```

### Filtering and projection

`where` keeps the rows a predicate accepts, and narrows the row type when the predicate is a type
guard. `notNull("column", …)` keeps the rows whose columns are neither `null` nor `undefined` and
narrows their types, which a predicate on a column cannot. `select` maps every row to a new value,
from a function, a column or dotted path (`"customer.country"`), or an object mapping output names
to paths (`{ customerId: "customerId", month: "month" }`). `distinct` drops rows structurally equal
to an earlier one, `offset` and `limit` skip and take.

```ts
import { from } from "typesafeql";

const busy = from(orders)
  .select({ customerId: "customerId", month: "month" })
  .distinct()
  .where((o) => o.month === "2026-02")
  .limit(2)
  .toArray();

console.log(busy);
// [
//   { customerId: 1, month: "2026-02" },
//   { customerId: 3, month: "2026-02" },
// ]

const contacts = [
  { name: "Ada", email: "ada@example.com" },
  { name: "Linus", email: null },
];
const emails = from(contacts)
  .notNull("email")
  .select((c) => c.email.toUpperCase())
  .toArray();
console.log(emails); // ["ADA@EXAMPLE.COM"]
```

`distinct` given column names, or a function of the row, compares those keys instead and keeps the
first whole row of each, as Postgres's `DISTINCT ON`. After an `orderBy` that picks the best row
of each key, one row even when several tie; `whereMax` below keeps the ties.

```ts
import { desc, from } from "typesafeql";

const biggest = from(orders)
  .orderBy(desc("total"))
  .distinct("month")
  .select((o) => [o.month, o.id])
  .toArray();
console.log(biggest); // [["2026-01", 101], ["2026-02", 104]]
```

`whereMax(value, { per })` keeps the rows whose value is the greatest of their group, every row of
a tie, unchanged and in input order; `whereMin` keeps the least. The value is a column or a
function of the row. `per` is a column, an array of columns or a function of the row; without it
the whole query is one group. Rows whose value is `null` or `undefined` drop out, as `max` skips
them. A second call breaks the ties of the first:

```ts
import { from } from "typesafeql";

const best = from(orders).whereMax("total", { per: "month" });
console.log(best.select("id").toArray()); // [101, 104, 106]

const earliest = best.whereMin("id", { per: "month" });
console.log(earliest.select("id").toArray()); // [101, 104]
```

### Joins

A join matches rows in one of three forms:

- **columns or paths**: `"id"` (or `"meta.id"`), a column or dotted path on both sides, or pairs
  `{ customerId: "id" }` (or `{ "order.customerId": "id" }`) of a path of the row and one of the
  other row, several pairs making a composite key. Both sides must have the paths, and the two
  paths of a pair must have comparable types: one assignable to the other, so joining a `string`
  column to a `number` column does not compile.
- **keys**: two selectors, `(row) => key` and `(other) => key`, for a key that is computed rather
  than read at a path. A composite key is a tuple, `(o) => [o.customer.id, o.month]`. The key types
  must be comparable, as for columns.
- **predicate**: one function of both rows, `(row, other) => boolean`, for conditions other than
  equality. It runs as a nested loop, calling the predicate for every pair of rows. It must declare
  both parameters: a lone key selector, the second one forgotten, does not compile.

Columns and keys run as a hash join. The matching row goes into a new column named by the source's
alias, `{ alias: source }`, which must not already be a column of the row; columns are never merged
flat. Joins that add a column need object rows. `joinMany`, `joinOne` and `joinOneUnsafe` take
`{ select }` last — a selector function or a column/dotted path — to put a value of each match under
the alias instead of the whole row.

| Method          | Row without a match | Row with n matches  | Adds to the row                         |
| --------------- | ------------------- | ------------------- | --------------------------------------- |
| `join`          | dropped             | n rows              | the match                               |
| `leftJoin`      | kept                | n rows              | the match, or `null`                    |
| `joinMany`      | kept                | one row             | the array of matches, `[]` when none    |
| `joinOne`       | kept                | one row             | the match if n = 1, otherwise `null`    |
| `joinOneUnsafe` | throws              | throws unless n = 1 | the match                               |
| `semiJoin`      | dropped             | one row             | nothing; the source needs no alias      |
| `antiJoin`      | kept                | dropped             | nothing; the source needs no alias      |
| `crossJoin`     | —                   | one row per element | each element of the source              |
| `fullJoin`      | kept, on both sides | n rows              | both aliases, `null` for a missing side |

`crossJoin` also takes a function of the row as its source, like SQL's `CROSS JOIN LATERAL` or
`UNNEST`: one `crossJoin` per level flattens nested arrays, every row keeping its parents' columns.

`zip({ alias: source })` pairs each row with the element at the same position, a join on the
ordinal. Every row stays, with `null` once the source has run out, and the source's elements past
the last row are ignored; add `notNull(alias)` to stop at the shorter side.

`join` drops a row without a match silently, and `joinOne` gives it `null`. Where the code before
asserted the match, `byId.get(row.id)!` or `find(…)!`, use `joinOneUnsafe`: it throws a
`RangeError` on a row with no match or several, so missing or duplicated data still fails loudly.
`zipUnsafe` likewise throws on sides of different lengths. Where several rows share a key and the first should win, as
`find` returns it, join `from(source).distinct(key)`, which keeps one row per key.

```ts
import { from } from "typesafeql";

const history = from(customers)
  .joinMany({ orders }, { id: "customerId" }, { select: "id" })
  .select({ name: "name", orders: "orders" })
  .toArray();
console.log(history);
// [
//   { name: "Ada", orders: [101, 103, 105] },
//   { name: "Linus", orders: [102, 106] },
//   { name: "Grace", orders: [104] },
//   { name: "Edsger", orders: [] },
// ]

const tiers = [
  { tier: "standard", from: 40, to: 100 },
  { tier: "large", from: 100, to: Infinity },
];
const tiered = from(orders)
  .leftJoin({ tier: tiers }, (o, t) => o.total >= t.from && o.total < t.to)
  .select((o) => `${o.id}: ${o.tier?.tier ?? "none"}`)
  .toArray();
console.log(tiered);
// ["101: large", "102: standard", "103: none", "104: standard", "105: standard", "106: standard"]

const silent = from(customers).antiJoin(orders, { id: "customerId" });
console.log(silent.select("name").toArray()); // ["Edsger"]

const buyers = from(orders)
  .joinOneUnsafe({ customer: customers }, { customerId: "id" }, { select: "name" })
  .select("customer")
  .distinct()
  .toArray();
console.log(buyers); // ["Ada", "Linus", "Grace"]

const medals = [{ label: "gold" }, { label: "silver" }, { label: "bronze" }];
const awarded = from(customers)
  .zip({ medal: medals })
  .select((c) => `${c.name}: ${c.medal?.label ?? "none"}`)
  .toArray();
console.log(awarded); // ["Ada: gold", "Linus: silver", "Grace: bronze", "Edsger: none"]
```

### Full join

`fullJoin` takes two named sources and keeps every row of both. Rows come in left order, each left
row once per match or once with `null` on the right, then the right rows nothing matched, with
`null` on the left. The row type is a union in which a `null` on one side proves the other side
present, so the code that classifies a diff needs no `!` and no `?.` after the check.

```ts
import { fullJoin } from "typesafeql";

const before = [
  { country: "UK", month: "2026-02", budget: 100 },
  { country: "FI", month: "2026-02", budget: 50 },
  { country: "US", month: "2026-02", budget: 80 },
];
const after = [
  { country: "UK", month: "2026-02", budget: 120 },
  { country: "US", month: "2026-02", budget: 80 },
  { country: "NL", month: "2026-02", budget: 30 },
];

const changes = fullJoin({ before }, { after }, { country: "country", month: "month" })
  .where((r) => r.before?.budget !== r.after?.budget)
  .select((r) =>
    r.before === null
      ? `added ${r.after.country}`
      : r.after === null
        ? `removed ${r.before.country}`
        : `${r.after.country}: ${r.before.budget} → ${r.after.budget}`,
  )
  .toArray();

console.log(changes); // ["UK: 100 → 120", "removed FI", "added NL"]
```

### Grouping and aggregates

`groupBy` takes one or more column names, an object mapping output column names to paths
(`{ country: "customer.country", month: "month" }`), or a function that gives each row an object
whose properties become the group's columns. `agg` then adds one column per aggregate. `agg` on a
query without `groupBy` folds all its rows into one value of the spec's shape.

The aggregates are `count`, `sum`, `avg`, `min`, `max`, `first`, `last`, `lastValue`, `array`,
`concat`, `every` and `some`. Every value or key argument (`sum`, `avg`, `min`, `max`, `lastValue`,
`array`, `concat`, `byKey`, `recordUnsafe`) accepts a column name, a dotted path or a selector
function; predicates (`count`, `every`, `some`, `filter`) are functions. `sum`, `avg`, `lastValue`
and `concat` skip `null` and `undefined` values, and `count` takes an optional predicate. `first`
and `last` give the first and last row; given sort keys, as `orderBy` takes them, they give the
first and last row in that order, the row of the least or greatest value. `concat(value, separator)`
joins strings, as SQL's `STRING_AGG`. Four functions wrap an aggregate, or a whole object of them:

- `filter(predicate, spec)` feeds it only the rows the predicate accepts, as SQL's
  `FILTER (WHERE …)`;
- `filterNotNull(columns, spec)` feeds it only the rows whose columns are all neither `null` nor
  `undefined` (`FILTER (WHERE c IS NOT NULL)`), narrowing those columns' types for the wrapped
  spec;
- `derive(spec, compute)` computes a value from its result, as `SUM(x) / COUNT(*)`;
- `byKey(key, spec)` and `recordUnsafe(domain, key, spec)` group again inside the group: `byKey` gives a
  `Map` in order of first appearance, `recordUnsafe` a plain object with every key of a fixed domain,
  empty groups included; a key outside the domain throws. A standalone
  `recordUnsafe(domain, path, count())` (or any spec that needs no row columns) requires that path
  on the row and composes directly inside `byKey`, `recordUnsafe` and `filter` without losing the
  surrounding query's row type.

```ts
import {
  avg,
  byKey,
  count,
  derive,
  filter,
  filterNotNull,
  from,
  recordUnsafe,
  sum,
} from "typesafeql";

const perCustomer = from(orders)
  .groupBy("customerId")
  .agg({
    orders: count(),
    refunds: count((o) => o.status === "refunded"),
    revenue: filter((o) => o.status === "paid", sum("total")),
    average: avg("total"),
    paidShare: derive(
      { n: count(), paid: count((o) => o.status === "paid") },
      ({ n, paid }) => paid / n,
    ),
  })
  .toArray();
console.log(perCustomer);
// [
//   { customerId: 1, orders: 3, refunds: 1, revenue: 165, average: 65, paidShare: 2 / 3 },
//   { customerId: 2, orders: 2, refunds: 0, revenue: 130, average: 65, paidShare: 1 },
//   { customerId: 3, orders: 1, refunds: 0, revenue: 50, average: 50, paidShare: 1 },
// ]

const byStatus = recordUnsafe(["paid", "refunded"], "status", count());
const summary = from(orders).agg({
  revenue: sum("total"),
  byStatus,
  byMonth: byKey("month", byStatus),
  paidByMonth: byKey("month", recordUnsafe(["paid", "refunded"], "status", sum("total"))),
});
console.log(summary);
// {
//   revenue: 375,
//   byStatus: { paid: 5, refunded: 1 },
//   byMonth: new Map([
//     ["2026-01", { paid: 2, refunded: 0 }],
//     ["2026-02", { paid: 3, refunded: 1 }],
//   ]),
//   paidByMonth: new Map([
//     ["2026-01", { paid: 200, refunded: 0 }],
//     ["2026-02", { paid: 145, refunded: 30 }],
//   ]),
// }

const tagged = [
  { tag: "vip" as "vip" | "new" | null, total: 100 },
  { tag: null, total: 50 },
  { tag: "new" as "vip" | "new" | null, total: 25 },
];
const byTag = from(tagged).agg({
  total: sum("total"),
  tagged: filterNotNull("tag", recordUnsafe(["vip", "new"], "tag", sum("total"))),
});
console.log(byTag);
// { total: 175, tagged: { vip: 100, new: 25 } }
```

```ts
import { concat, desc, first, from } from "typesafeql";

const months = from(orders)
  .groupBy("month")
  .agg({
    ids: concat((o) => String(o.id), ", "),
    biggest: first(desc("total")),
  })
  .select((m) => ({ month: m.month, ids: m.ids, biggest: m.biggest?.id }))
  .toArray();
console.log(months);
// [
//   { month: "2026-01", ids: "101, 102", biggest: 101 },
//   { month: "2026-02", ids: "103, 104, 105, 106", biggest: 104 },
// ]
```

A custom aggregate is an `init`, a `step` and a `done`. `step` may mutate the state and return it;
`done` may be called many times, also between steps (a window reads a growing frame after every
row), so it must return a value later steps do not change: copy a mutable accumulator rather than
returning it. Make the aggregate generic in the row, like the built-in ones, so that it takes the
row type from where it is used.

```ts
import { aggregate, from } from "typesafeql";

const distinct = <Row>(value: (row: Row) => unknown) =>
  aggregate({
    init: () => new Set<unknown>(),
    step: (seen: Set<unknown>, row: Row) => seen.add(value(row)),
    done: (seen) => seen.size,
  });

const buyers = from(orders)
  .groupBy("month")
  .agg({ buyers: distinct((o) => o.customerId) })
  .toArray();
console.log(buyers);
// [
//   { month: "2026-01", buyers: 2 },
//   { month: "2026-02", buyers: 3 },
// ]
```

### Window functions

`window(over, columns)` adds columns computed over each row's window: the rows of its partition,
in `over.orderBy` order. Rows are neither dropped nor reordered, and the new columns are merged
flat into the row, replacing columns of the same names. A column is either a window function,
computed from the row's place in its partition, or any aggregate or spec, folded over the row's
frame.

- `over`: `partitionBy` (a column or dotted path, several paths, or a function; one partition when
  absent), `orderBy` (as in `orderBy`), `frame`. Leave it out, `window(columns)`, for one partition
  in input order.
- Window functions: `rowNumber`, `rank`, `denseRank`, `lag` and `lead` (`null` past the end of the
  partition; their value may be a column, dotted path or selector), and custom ones from
  `windowFunction`.
- `frame: [from, to]` gives the rows an aggregate folds as offsets from the current row in window
  order; `[-2, 0]` is the two rows before and the current one, `±Infinity` leaves an end open.
  The default is `[-Infinity, 0]` with `orderBy`, which makes running totals, and the whole
  partition without.

The rank of every order in its month, ties sharing a rank, then one customer's running total and
previous order. To keep only the best rows of each group, `whereMax` is shorter than a rank and a
`where`.

```ts
import { asc, desc, from, lag, rank, sum } from "typesafeql";

const ranked = from(orders)
  .window({ partitionBy: "month", orderBy: desc("total") }, { rank: rank() })
  .select((o) => [o.id, o.rank])
  .toArray();
console.log(ranked);
// [
//   [101, 1],
//   [102, 2],
//   [103, 4],
//   [104, 1],
//   [105, 3],
//   [106, 1],
// ]

const timeline = from(orders)
  .where((o) => o.customerId === 1)
  .window({ orderBy: asc("id") }, { running: sum("total"), previous: lag("total") })
  .select((o) => [o.id, o.total, o.running, o.previous])
  .toArray();
console.log(timeline);
// [
//   [101, 120, 120, null],
//   [103, 30, 150, 120],
//   [105, 45, 195, 30],
// ]
```

An aggregate over a whole partition is computed once and every row of the partition gets the same
value, the same array for `array()`: copy it before changing it.

`lastValue(value)` over a frame open at the start carries the last value that is not `null`
forward, as SQL's `LAST_VALUE(value) IGNORE NULLS`. Without `orderBy` the default frame is the
whole partition, so a running value needs the frame written out:

```ts
import { from, lastValue } from "typesafeql";

const log = [
  { day: 1, status: "open" },
  { day: 2, status: null },
  { day: 3, status: "closed" },
  { day: 4, status: null },
];
const statuses = from(log)
  .window({ frame: [-Infinity, 0] }, { status: lastValue("status") })
  .select("status")
  .toArray();
console.log(statuses); // ["open", "open", "closed", "closed"]
```

Frames count rows, unlike SQL's default `RANGE` frame: rows that tie in `orderBy` (peers) are not
pulled into each other's frames, so a running total differs between them. Ranking functions do
see peers: `rank` and `denseRank` give them one rank.

```ts
import { asc, from, sum } from "typesafeql";

const february = from(orders)
  .where((o) => o.month === "2026-02")
  .window({ orderBy: asc("total") }, { running: sum("total") })
  .select((o) => [o.id, o.total, o.running])
  .toArray();

// SQL's default frame would give both orders of 50 the running total 175.
console.log(february);
// [
//   [103, 30, 30],
//   [104, 50, 125],
//   [105, 45, 75],
//   [106, 50, 175],
// ]
```

### Ordering

`orderBy` takes one or more keys, each `asc(key)` or `desc(key)`, where the key is a column name,
a dotted path or a selector; later keys break the ties of earlier ones. Every key needs `asc` or
`desc`, so that the direction is written out: a bare column name or selector does not compile. The
sort is stable.
`null` and `undefined` sort last in both directions. Strings compare by UTF-16 code unit, as `<`
does, not by locale; numbers and bigints numerically, dates by time, `false` before `true`.

```ts
import { asc, desc, from } from "typesafeql";

const people = [
  { name: "bob", age: null },
  { name: "Bea", age: 30 },
  { name: "al", age: 41 },
];

const byAge = from(people).orderBy(desc("age"));
console.log(byAge.select("name").toArray()); // ["al", "Bea", "bob"]

const byName = from(people).orderBy(asc((p) => p.name.toLowerCase()));
console.log(byName.select("name").toArray()); // ["al", "Bea", "bob"]
```

### Results

A query runs when it is iterated (`for … of`, spread) or turned into a result:

- `toArray()` collects the rows;
- `first()` gives the first row, or `null`, and pulls only that row; `firstUnsafe()` throws on an
  empty query instead;
- `toMap(key, value?)` and `toRecord(key, value?)` index the rows, or a value of each row, by a
  key; on a duplicate key the last row wins. `toMap` compares keys as `Map` does, so an array key
  matches only itself;
- `toIndex(key, value?)` builds an index whose keys compare structurally, as join keys do:
  `get([a, b])` finds the row of a composite key with no string glued from its parts, or gives
  `null`. Use it for
  lookups outside a query, where a join does not fit;
- `agg(spec)` folds all rows, as in [Grouping and aggregates](#grouping-and-aggregates);
- `pipe(operator)` applies a function of the query without leaving the chain, for operators of
  your own.

```ts
import { desc, from, type Query } from "typesafeql";

const lastOrder = from(orders).toRecord("customerId", "id");
console.log(lastOrder); // { 1: 105, 2: 106, 3: 104 }

const top =
  <T>(n: number, key: (row: T) => number) =>
  (query: Query<T>) =>
    query.orderBy(desc(key)).limit(n);

const biggest = from(orders)
  .pipe(top(2, (o) => o.total))
  .first();
console.log(biggest?.id); // 101
```

## Lint rules

The package ships an [oxlint](https://oxc.rs/docs/guide/usage/linter/js-plugins) plugin that finds
code TypesafeQL should replace. Enable it in `.oxlintrc.json`:

```json
{
  "jsPlugins": ["typesafeql/oxlint"],
  "rules": {
    "typesafeql/prefer-join": "warn",
    "typesafeql/prefer-group-by": "warn",
    "typesafeql/prefer-agg": "warn",
    "typesafeql/prefer-window": "warn",
    "typesafeql/prefer-path": "warn"
  }
}
```

`typesafeql/oxlint` also exports this configuration as `recommended`: spread it into the `lint`
block of a Vite+ config, or pass it to `extends` in `oxlint.config.ts`. The plugin loads in ESLint 9
too, as `plugins: { typesafeql }` with its default export.

| Rule              | Reports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Points to                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `prefer-join`     | `find` or `filter` over another collection inside `map`, `flatMap`, `forEach`, `reduce` or `for…of`, matching on a key; a `Map` or object index built from one collection and read for every row of another, once per pass however many indexes it reads; a lookup by a key glued into a string; a row of another array read at the position of the row, `others[index].name`; nested `for…of` loops whose `if` matches the two rows on a key; any of these whose match the code asserts with `!` | `join`, `leftJoin`, `joinMany`, `joinOneUnsafe`, `zip`, array keys                    |
| `prefer-group-by` | a `Map` or an object whose entries are read and updated for every row: counters, sums, text joined per key; rows collected or a state kept per key glued into a string                                                                                                                                                                                                                                                                                                                            | `groupBy(…).agg(…)`, `byKey`, `recordUnsafe`, array keys                              |
| `prefer-agg`      | three or more separate passes that each compute a total over one collection: `reduce`, `filter(…).length`, `Math.max(...rows.map(…))`                                                                                                                                                                                                                                                                                                                                                             | one `agg({ … })`                                                                      |
| `prefer-window`   | `rows[index - 1]` or `rows[index + 1]` inside a callback over the same `rows`, compared with the current row on one column while another of its columns is read: the previous or next row of the same group; inside a pass over groups, the best rows of each, a `filter` on the greatest value or the first row of a sort                                                                                                                                                                        | `window` with `partitionBy` and `lag`, `lead` or `rank`, `first(desc(…))`, `distinct` |
| `prefer-path`     | trivial field-reading selectors inside TypesafeQL queries, aggregates, sort keys, windows and joins, such as `sum((o) => o.total)` or `.select((o) => ({ country: o.customer.country }))`, and redundant single-field join keys such as `{ id: "id" }`                                                                                                                                                                                                                                            | column names, dotted paths (`"customer.country"`), path maps and column join keys     |

Two rules take options. `prefer-join` with `{ "semiJoins": true }` also reports a search or lookup
that only keeps or drops rows, such as `users.filter((u) => orders.some((o) => o.userId === u.id))`;
by default one `filter` with a membership test is left alone. `prefer-agg` with `{ "min": 2 }`
lowers its threshold from three passes.

The rules stay silent on what plain JavaScript does well: collecting rows into arrays per key,
building an index, a lookup in a `Map` the function was given or fills on demand as a cache, a
search of a collection the row itself holds or selects, a list the loop itself grows, a neighbour
read by position in one pass over one array, a pass over a small fixed list (an array literal, or
a constant written out in the code), a collection split over a list of keys, a scan that carries a
state from row to row, and code that runs in a browser page through `page.evaluate` and the like.
`prefer-join` reports a search or nested loops only when they match the two rows on a key, an
equality among the `&&` of the condition: one on ranges, offsets, membership in an array or
alternatives under `||` is as long written as a join, and is left alone. So is a search whose miss
throws an error of the author's own, `if (!match) throw new Error(…)`.

An oxlint JS plugin has no type information, so the rules go by the shape of the code, and part of
what they report is better left as it is: in one 70,000-line codebase, 9 of 47 reports stayed,
4 of them in tests and rendering code. Keep the rules at `warn` rather than failing a build on
them. Silence a report on the spot,
with the reason, `// oxlint-disable-next-line typesafeql/prefer-join -- runs per frame`, and turn the rules off for code the library does not suit as a whole, such as tests that assert
row by row and rendering hot paths, with `overrides` in `.oxlintrc.json`:

```json
{
  "overrides": [
    {
      "files": ["**/*.test.ts", "**/*.test.tsx", "**/tests/**"],
      "rules": {
        "typesafeql/prefer-join": "off",
        "typesafeql/prefer-group-by": "off",
        "typesafeql/prefer-agg": "off",
        "typesafeql/prefer-window": "off"
      }
    },
    {
      "files": ["src/components/**"],
      "rules": { "typesafeql/prefer-join": "off", "typesafeql/prefer-window": "off" }
    }
  ]
}
```

Turn off the rules, not the linter: where linting also type-checks, as in Vite+ with `typeCheck:
true`, leaving test files out through `ignorePatterns` leaves their types unchecked as well.

A rewrite is not always shorter. With a formatter's line width of 80, a join with two key
selectors takes five lines where a `Map` index and its `get` took two or three; what it buys is
typed rows without `!`, array keys instead of glued strings, and one pass for several totals.

## Semantics

- **Absence is `null`, never `undefined`.** The missing side of `leftJoin`, `joinOne`, `zip` and
  `fullJoin`, `lag` and `lead` past the ends of the partition, `avg`, `min`, `max`, `first`,
  `last` and `lastValue` over no values, `first()` on an empty query, and a dotted path whose
  intermediate object is `null` or `undefined` are all `null`. `toMap` and `toRecord` return a
  plain `Map` and object, where a missing key reads as `undefined` as usual.
- **Only an `Unsafe` operator throws on the data.** Where an operator could throw or give `null`, it
  gives `null`, and a twin named with `Unsafe` throws a `RangeError` instead: `firstUnsafe()` on an
  empty query, `joinOneUnsafe` on a row with no match or several, `zipUnsafe` on sides of different
  lengths. `recordUnsafe` throws on a key outside its domain and has no twin: `byKey` takes any key. The `Unsafe` twins type the value without `null`. Invalid arguments, such as a negative
  `limit`, still throw when the query is built.
- **Keys compare structurally, with JavaScript semantics.** Join keys, group keys, partitions and
  `distinct` compare primitives by SameValueZero and never across types (`1`, `"1"` and `1n`
  differ); arrays element by element; plain objects property by property, in any order; dates by
  time; any other object by identity. `null` matches `null` and `undefined` matches `undefined`,
  unlike SQL's `NULL`. `toMap` uses the `Map`'s own key semantics.
- **Order is kept.** Joins keep the order of the left rows and give each row's matches in source
  order; groups come in order of first appearance; `window` keeps rows in place; only `orderBy`
  sorts, stably.
- **Queries are lazy.** Building a query runs nothing, and every iteration runs it again, which
  works as long as its sources can be read again (a generator object cannot). `where`, `select`,
  `distinct`, `limit`, `offset`, `crossJoin` and the left side of joins stream rows one at a time;
  the right side of a join is read once per run, and `orderBy`, `groupBy` and `window` read all
  their rows first. `limit` stops pulling rows once it has enough.
- **Know the costs.** A key join costs one lookup per row; a predicate join calls the predicate for
  every pair of rows. A window aggregate over the whole partition is folded once, one over a frame
  open at the start folds each row once, and any frame with a bounded start, such as `[-2, 0]`, is
  folded anew for every row: n rows × the frame's width. Every step allocates a row object and
  composite keys are encoded per row, so a query runs several times slower than a loop written by
  hand: joining 300,000 rows and grouping them took 50–120 ms against 20 ms on a laptop. Grouping
  by column names or by a primitive key is the fast path; a key built as an object costs the most.
- **The last row wins** in `toMap` and `toRecord`; `groupBy` and `byKey` keep the first key of
  each group.

### Why `filter` and `derive` wrap

`filter(predicate, aggregate)` and `derive(aggregate, compute)` wrap the aggregate rather than
chain on it, as `count().filter(…)` would. An aggregate such as `count()` learns its row type from
where it stands in the spec; TypeScript gives no such context to the object a method is called on,
so a chained `filter` would see rows of type `unknown`. Wrapped, the predicate takes the row type
from the spec.

## License

[MIT](LICENSE)
