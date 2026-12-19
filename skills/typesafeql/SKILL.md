---
name: typesafeql
description: >-
  Use BEFORE writing or changing TypeScript that works on two or more in-memory collections at once or summarises one per group: this project installs typesafeql for that code, so load this skill first instead of hand-writing Maps and loops. Triggers: looking up or attaching related rows of another collection (a Map or index built for lookups, .find or .filter inside .map or a loop, nested loops over two arrays, composite string keys); per-group aggregates (counts, totals, averages per key, nested breakdowns); comparing two lists into added, removed and changed; ranking or top-N per group, running totals, values of the previous or next row; a typesafeql/prefer-* lint diagnostic; code that imports typesafeql. Plain JavaScript covers the rest: skip for a single map, filter, sort, find or reduce over one collection, grouping without aggregates, one Map lookup, async streams, data a database can query, hot loops over large data, and logic that does not reshape data.
metadata:
  purpose: >-
    Decide whether TypesafeQL fits an in-memory data transformation, then write correct, idiomatic TypesafeQL on the first try: joins, grouped and nested aggregates, full-join diffs and window functions, with the rules and compile errors that differ from SQL and lodash habits.
  type: core
  library: typesafeql
  library_version: "0.6.0"
sources:
  - src/*.ts
  - src/oxlint/*.ts
  - test/examples.test.ts
  - test/examples.types.ts
---

# TypesafeQL

`typesafeql` runs SQL-shaped queries (joins, `GROUP BY` with aggregates, window functions) over
in-memory iterables, synchronously, inferring the row type at every step. It has no dependencies.

## 1. Decide whether it fits

TypesafeQL fits when the transformation is **relational**: it combines or summarises collections.
Apply the test to the code in front of you, not to the wording of the request.

Use TypesafeQL for:

- matching rows of two or more collections by key or by condition, where the result combines them;
- grouping with aggregates beyond a bare grouping: several totals in one pass, counters per group,
  nested breakdowns such as a Map of Records of counts;
- diffing two collections into added, removed and changed rows;
- per-group ranking, top-N with ties, running totals, previous or next-row values;
- a pipeline chaining two or more of these.

Write plain JavaScript for:

- a single `map`, `filter`, `sort`, `find` or `reduce`;
- one `Object.groupBy` or `Map.groupBy` without aggregates;
- one lookup in a `Map`;
- one search on a range, an offset or membership in an array (`find((q) => q.start <= x)`), or a
  split of one collection over a list of keys, with nothing else relational around it: a join on a
  predicate is the same scan and longer;
- asynchronous streams: TypesafeQL is synchronous, so collect the data into an array first and
  query the array;
- data that lives in a database: query it there;
- domain algorithms that are not a change of data shape (graph search, scheduling, parsing);
- hot paths where a hand-written loop over large data matters.

Map each step of the hand-written code to its operator:

| In the code                                                                  | TypesafeQL                                                                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| a `Map` index built only to `.get` inside `.map`, or `.find` in `.map`       | `leftJoin` (keeps rows without a match) or `join` (drops them), on columns `{ productId: "id" }`              |
| the same with the match asserted: `byId.get(k)!`, `find(…)!`, a throw        | `joinOneUnsafe`, which throws on a row without exactly one match                                              |
| `.filter` inside `.map` to attach children, or a Map of arrays               | `joinMany`                                                                                                    |
| `.map((m) => m.text)` after `joinMany`, `note?.text ?? null` after `joinOne` | `{ select: "text" }` (column, dotted path or selector) as the last argument of the join                       |
| a match on a range, overlap or other non-equality                            | any join with one predicate of both rows                                                                      |
| composite string keys such as `` `${a}\0${b}` ``                             | columns `{ a: "x", b: "y" }` or an array key `(row) => [row.a, row.b]`; `toIndex` for lookups outside a query |
| `filter((x) => ids.has(x.id))` against a `Set` from another list             | `semiJoin`; with `!ids.has`, `antiJoin`                                                                       |
| `flatMap` over a nested array, keeping the parent                            | `crossJoin({ tag: (row) => row.tags })`                                                                       |
| grouping, then several `reduce`s or counters in a loop                       | `groupBy(…).agg({ … })`                                                                                       |
| the best, first or latest row of each group (argmax)                         | `orderBy(desc("col")).distinct("key")`, or `first(desc("col"))` inside `agg`                                  |
| the best rows of each group with ties: a `max`, then a `filter` on it        | `whereMax("col", { per: "key" })`, `whereMin`; chain a second call to break ties                              |
| texts joined per key                                                         | `concat("text", separator)` inside `agg`                                                                      |
| a type guard written to drop rows with a `null` column                       | `notNull("column")`; `filterNotNull("column", spec)` inside `agg`                                             |
| nested breakdowns (a Map of Records of counts)                               | `agg` with `byKey` and `recordUnsafe`                                                                         |
| two lists compared key by key into added, removed, changed                   | `fullJoin`                                                                                                    |
| sorting, then numbering or comparing neighbours within each group            | `window` with `rank`, `rowNumber`, `lag`, `lead`, a running `sum`                                             |
| a comparator of several keys, `(a, b) => b.n - a.n \|\| a.id - b.id`         | `orderBy(desc("n"), asc("id"))`; a `localeCompare` order stays a comparator on the result                     |
| nested `flatMap`s that copy parent fields into each child row                | one `crossJoin({ child: (row) => row.children })` per level                                                   |
| two lists matched by index, `second[i]` inside `first.map`                   | `zip`, `null` past the shorter source; `zipUnsafe` throws instead                                             |
| a `let` carrying the last value seen to later rows                           | `window` with `lastValue` over `frame: [-Infinity, 0]`                                                        |
| a heading and the rows up to the next one; unordered pairs `slice(i+1)`      | read [windows](references/windows.md) and [joins](references/joins.md)                                        |

When a `typesafeql/prefer-…` lint diagnostic is what brought you here, or the task is to find
where the library applies across a codebase, read [lint](references/lint.md).

Done when every relational step has its operator, or you have chosen plain JavaScript and stop here.

## 2. Write the query

```ts
import { count, desc, from, sum } from "typesafeql";

const customers = [
  { id: 1, name: "Ada", country: "UK" },
  { id: 2, name: "Alan", country: "UK" },
  { id: 3, name: "Linus", country: "FI" },
  { id: 4, name: "Grace", country: "US" },
];
const orders = [
  { id: 10, customerId: 1, total: 30 },
  { id: 11, customerId: 1, total: 20 },
  { id: 12, customerId: 2, total: 12 },
  { id: 13, customerId: 3, total: 15 },
  { id: 14, customerId: 3, total: 4 },
  { id: 15, customerId: 4, total: 18 },
];

const revenueByCountry = from(customers)
  .join({ order: orders }, { id: "customerId" })
  .where(({ order }) => order.total >= 10)
  .groupBy("country")
  .agg({ orders: count(), revenue: sum("order.total") })
  .where((group) => group.revenue >= 16) // HAVING
  .orderBy(desc("revenue"))
  .toArray();
// [{ country: "UK", orders: 3, revenue: 62 }, { country: "US", orders: 1, revenue: 18 }]
```

Before writing a family of operators, read its reference:

- joining collections (`join`, `leftJoin`, `joinMany`, `semiJoin`, `antiJoin`, `crossJoin`): read
  [joins](references/joins.md);
- grouping or summarising (`groupBy`, `agg`, `byKey`, `recordUnsafe`, `filter`, `filterNotNull`, `derive`): read
  [aggregates](references/aggregates.md);
- comparing two versions of a collection (`fullJoin`): read [diffs](references/diffs.md);
- ranking, top-N, running totals, previous or next rows (`window`): read
  [windows](references/windows.md).

The query methods are `where`, `notNull`, `whereMax` and `whereMin` (the best rows of each group,
ties included), `select`, the joins, `groupBy(…).agg(…)`, `window`, `orderBy`, `distinct` (of whole
rows, or of the first row per key: `distinct("col")`), `zip`, `limit`, `offset` and
`pipe(operator)` for a function of the query; the terminals are `toArray`, `first`, `toMap`,
`toRecord`, `toIndex` (keys compared structurally), `agg`, `for…of` and spread. `entries(mapOrObject)` turns
a `Map` or a plain object into `{ key, value }` rows.

### Rules that differ from SQL and lodash

- **An inner `join` drops a row without a match, silently.** Code that asserted the match,
  `index.get(key)!` or `find(…)!`, failed loudly on missing data; rewrite it with `joinOneUnsafe`,
  which throws on a row with no match or several, never with `join`. Use `leftJoin` or `joinOne`
  where a missing match is expected and handled.
- **Only an `Unsafe` operator throws on the data.** An operator that could throw or give `null`
  gives `null`; its twin named with `Unsafe` throws a `RangeError` and types the value without
  `null`: `first()` and `firstUnsafe()`, `joinOne` and `joinOneUnsafe`, `zip` and `zipUnsafe`.
  `recordUnsafe` throws on a key outside its domain and has no twin; use `byKey` when keys may
  fall outside a known list.
  Reach for the `Unsafe` one only where the old code asserted with `!` or a `throw`.
- **Calls run in the order written**, each on the rows the previous call produced, not in SQL
  clause order. The usual order is `from` → `where` → joins → `groupBy(…).agg({…})` → `where` (this
  is `HAVING`) → `window` → `select` → `orderBy` → `limit`. A `where` before the joins shrinks them;
  one on a joined column goes after its join. `orderBy` sees only the columns `select` kept, so sort
  before the `select` to order by a column it drops.
- **Queries are lazy and re-runnable.** Building one runs nothing; every terminal runs the whole
  pipeline again. A source that is a generator or other one-shot iterator yields rows on the first
  run only, so later runs come out empty: spread it into an array first. When a query feeds several
  terminals, materialise it once with `toArray()` and start the others from that array.
- **Some operators materialise.** `orderBy`, `groupBy(…).agg`, `window` and the right side of a
  join read all their rows on every run; `where`, `select`, `limit`, `offset`, `distinct`,
  `crossJoin` and the left side of joins stream, so a `limit` stops the streaming work before it.
- **`groupBy` always ends in `.agg({…})`**, which gives one row per group; there is no grouped
  array as lodash's `groupBy` gives, so collect a group's rows with the `array()` aggregate. `agg`
  called on a query instead is a terminal: `from(rows).agg({ n: count() })` returns a plain object.
- **A join adds one column named by its alias** and never merges columns: joining
  `{ order: orders }` onto customers gives rows `{ ...customer, order }`; flatten in `select` when
  needed. Each sources object has exactly one alias, the alias must not already be a column, and
  joined rows must be objects; `from({ customer: customers })` names the starting rows too.
- **`groupBy(…).agg()` and `window()` merge flat**: their columns land beside the existing ones,
  replacing columns of the same name.
- **Columns and dotted paths work wherever a value or key is read**, in `select`, `groupBy({ alias: "a.b" })`,
  `distinct`, `whereMax`/`whereMin` (and `per`), `orderBy` (`asc`/`desc`), `window` (`partitionBy`,
  `lag`, `lead`), joins (`KeyColumns` and `{ select }`), `toMap`, `toIndex`, `toRecord`, and
  value/key aggregates (`sum`, `avg`, `min`, `max`, `lastValue`, `array`, `concat`, `byKey`,
  `recordUnsafe`). Traversing through `null` or `undefined` produces `null` (typed `T | null`).
  Predicates (`where`, `count`, `every`, `some`, `filter`) always take functions; `filterNotNull`
  takes one or more top-level column names.
- **Column names, dotted paths and key selectors run a hash join; one predicate of both rows runs a
  nested loop**, calling it for every pair, O(n·m). Join on columns or paths, `"id"`,
  `{ customerId: "id" }` or `{ "order.customerId": "id" }`, when keys are columns or nested paths,
  on key selectors when a key is computed, and on a predicate only for conditions other than
  equality.
- **Keys compare structurally.** A composite key is an array, compared element by element; plain
  objects compare by properties in any order, dates by time, class instances by identity.
  Primitives never match across types: `1`, `"1"` and `1n` are three keys.
- **`null` keys match each other**, and `undefined` matches `undefined`: JavaScript equality, not
  SQL `NULL`. Drop rows with a `null` key in a `where` before joining when `null` means "no
  reference".
- **Absence is always `null`**, never `undefined`: the missing side of `leftJoin` and `fullJoin`,
  `joinOne` and `zip`, `first()` of an empty query, `toIndex(…).get` of a missing key, `avg`, `min`
  and `max` over no values, `lag` and `lead` at a partition edge, and a dotted path whose
  intermediate object is `null` or `undefined`. Test it with `=== null` or `??`.
- **Aggregate modifiers wrap; they never chain**: `count(predicate)`, `filter(predicate, aggregate)`,
  `filterNotNull(columns, aggregate)` and `derive(aggregate, (result) => …)`. An aggregate has no methods.
- **Window frames count rows.** With an `orderBy` a window aggregate folds the rows from the start
  of the partition to the current one; unlike SQL's default `RANGE` frame, rows tied in the
  `orderBy` are not folded together, so a running total differs between ties.
- **`fullJoin` is a top-level function** with both sides named:
  `fullJoin({ before }, { after }, keyOfBefore, keyOfAfter)`.
- **`toMap` and `toRecord` keep the last row** of a duplicate key, as `new Map(entries)` does; a
  join keeps one row per match. `toMap` compares keys as `Map` does, so an array key finds nothing;
  `toIndex` compares them structurally and its `get` gives `null` for a missing key.
- **Every sort key is `asc(key)` or `desc(key)`**, the key a column name, dotted path or selector,
  in `orderBy`, `over.orderBy`, `first` and `last`; further keys break ties. Neither
  `orderBy("total")` nor `orderBy((r) => r.total)` compiles, and a bare key forced through throws a
  `TypeError`.
  Strings compare by UTF-16 code unit (`"B"` before `"a"`), not by locale; `null` sorts last in both
  directions. For a locale order, sort the result array with `localeCompare`.

### Compile errors

TypesafeQL encodes its rule in the error message, as a property name that cannot be satisfied:

| The message contains                                                                         | Fix                                                                                                                                 |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `the join keys of the two sides have different types`                                        | Convert one key (`String(order.userId)`); give both composite keys the same arity.                                                  |
| `a join predicate takes both rows; pass two key selectors to join by key`                    | Add the missing second key selector; a predicate declares both parameters, `(row, other) => …`.                                     |
| `the alias "x" is already a column of the row`                                               | Rename the alias. The `implicitly has an 'any' type` errors on the key selectors vanish with it.                                    |
| `a sources object needs exactly one alias`                                                   | One sources object per source: chain one join per collection.                                                                       |
| `the two sides of a full join need different aliases`                                        | Rename one side of the `fullJoin`.                                                                                                  |
| `pass an object with one column per aggregate or window function`                            | Name the column: `.agg({ n: count() })`, `.window(over, { rank: rank() })`.                                                         |
| `The 'this' context of type 'Query<number>' is not assignable to … 'Query<object>'`          | The rows are not objects; name them: `from({ id: ids })`.                                                                           |
| `No overload matches this call` on `groupBy(fn)`, `'…' is not assignable to type 'object'`   | Return an object from the key function, `(row) => ({ day: row.day })`, pass column names, or pass a path map `{ day: "meta.day" }`. |
| `is not assignable to type 'MaybeNumber'`                                                    | `sum` and `avg` take numbers; convert with `Number(…)`.                                                                             |
| `MatchingColumn`, or `has no properties in common with`, on the columns of a join            | A side lacks the column or path, or the pair's two paths cannot match; check both rows, or use key selectors.                       |
| `PathTo` on `whereMax`, `whereMin` or aggregates; `Order<OrderableColumn<"x">>` in `orderBy` | The rows lack the column/path, or its value has the wrong type (e.g. non-orderable or non-numeric); pass a selector instead.        |

Fix the reported cause; a cast, `any` or `!` added to silence these errors hides a wrong query.

## 3. Check the result

The work is done when the project's type check passes without casts, `any` or `!` added for
TypesafeQL, and, for a refactoring, the query returns exactly what the old code returned on input
that includes a row without a match, a duplicate key, a `null` key and an empty collection. These
are where a hand-written lookup and a join differ: an inner join drops the unmatched row, a
duplicate key on the joined side multiplies rows where `Map.get` returned the last one, and an
empty input gives `null` or `0` from aggregates.
