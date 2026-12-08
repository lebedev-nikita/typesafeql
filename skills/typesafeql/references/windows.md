# Windows

`query.window(over, columns)` adds columns computed from each row's partition, like SQL
`OVER (PARTITION BY … ORDER BY …)`. It keeps every row and the input order; filter on the new
columns with `where` and sort with `orderBy` afterwards. The columns merge flat into the row, and
later windows and `where`s see them.

`over` has three optional fields, and may be left out, `window(columns)`, for one partition in
input order:

- `partitionBy: (row) => key`: rows with structurally equal keys form a partition; return an array
  for several columns. Absent: all rows form one partition.
- `orderBy`: `asc(key)`, `desc(key)` or an array of them, the key a column name or a selector, as
  in `query.orderBy`; ties keep input order.
- `frame: [from, to]`: the rows the aggregates fold, as row offsets from the current row, `-Infinity`
  or `Infinity` for an open end. `[-2, 0]` is the two rows before and the current one.

The columns are window functions or aggregates, in an object with one name per column:

| Column                                  | Value per row                                                    |
| --------------------------------------- | ---------------------------------------------------------------- |
| `rowNumber()`                           | 1, 2, 3, … in the partition; ties get distinct numbers           |
| `rank()`                                | ties share a rank, the next rank skips: 1, 1, 3                  |
| `denseRank()`                           | ties share a rank, the next rank follows: 1, 1, 2                |
| `lag(value, offset = 1)`                | the value `offset` rows earlier, `null` at the partition's start |
| `lead(value, offset = 1)`               | the value `offset` rows later, `null` at the partition's end     |
| any aggregate or spec, such as `sum(…)` | folded over the row's frame                                      |
| `lastValue(value)`                      | the frame's last value that is not `null`: a value carried ahead |

The window functions ignore `frame`. An aggregate's default frame depends on `orderBy`:

- with `orderBy`: `[-Infinity, 0]`, from the start of the partition to the current row, a running
  value. Unlike SQL's default `RANGE` frame, rows tied in `orderBy` are not folded together: the
  running total of the first of two tied rows excludes the second.
- without `orderBy`: the whole partition, the same value on every row of it.

Over the whole partition and over frames open at the start, the cost is linear; any other frame
folds n × its width rows.

## The best rows of each group, and top-N

The best rows of each group, every row of a tie, need no window: `whereMax(value, { per })` keeps
the rows whose value is the greatest of their group, unchanged and in input order, and `whereMin`
the least. Chain a second call to break ties. For one row per group without ties,
`orderBy(desc(…)).distinct(key)` is enough.

```ts
import { desc, from, rank } from "typesafeql";

const sales = [
  { region: "north", month: 1, rep: "ann", amount: 50 },
  { region: "north", month: 1, rep: "bob", amount: 70 },
  { region: "north", month: 1, rep: "cat", amount: 70 },
  { region: "south", month: 1, rep: "dan", amount: 40 },
  { region: "north", month: 2, rep: "ann", amount: 60 },
  { region: "south", month: 1, rep: "eve", amount: 30 },
];

const best = from(sales)
  .whereMax("amount", { per: ["region", "month"] })
  .select((s) => [s.region, s.month, s.rep])
  .toArray();
// [["north", 1, "bob"], ["north", 1, "cat"], ["south", 1, "dan"], ["north", 2, "ann"]]
```

For the top N with N above 1, filter on a window: `rank` keeps every row tied for a place,
`rowNumber` exactly N rows per partition.

```ts
const topTwo = from(sales)
  .window({ partitionBy: (s) => [s.region, s.month], orderBy: desc("amount") }, { place: rank() })
  .where((s) => s.place <= 2)
  .select((s) => [s.region, s.month, s.rep])
  .toArray();
// [["north", 1, "bob"], ["north", 1, "cat"], ["south", 1, "dan"], ["north", 2, "ann"], ["south", 1, "eve"]]
```

## Running totals, previous rows and moving averages

```ts
import { asc, avg, from, lag, sum } from "typesafeql";

const daily = [
  { day: "2026-01-01", visits: 10 },
  { day: "2026-01-02", visits: 14 },
  { day: "2026-01-03", visits: 9 },
  { day: "2026-01-04", visits: 15 },
];

const trend = from(daily)
  .window({ orderBy: asc("day") }, { total: sum((d) => d.visits), previous: lag((d) => d.visits) })
  .window({ orderBy: asc("day"), frame: [-1, 0] }, { moving: avg((d) => d.visits) })
  .select((d) => ({ ...d, change: d.previous === null ? null : d.visits - d.previous }))
  .toArray();
// total:    10, 24, 33, 48
// previous: null, 10, 14, 9
// moving:   10, 12, 11.5, 12
// change:   null, 4, -5, 6
```

## A group total on every row

Without `orderBy` an aggregate folds the whole partition, as a `groupBy` joined back to its rows:

```ts
import { from, sum } from "typesafeql";

const lines = [
  { order: 1, sku: "a", amount: 30 },
  { order: 1, sku: "b", amount: 10 },
  { order: 2, sku: "a", amount: 5 },
];

const shares = from(lines)
  .window({ partitionBy: (l) => l.order }, { orderTotal: sum((l) => l.amount) })
  .select((l) => ({ ...l, share: l.amount / l.orderTotal }))
  .toArray();
// share: 0.75, 0.25, 1
```

## Where each section ends

`lead` gives the next row's value, such as the start of the following heading. For one array and
nothing else, `headings.map((h, i) => ({ ...h, end: headings[i + 1]?.start ?? text.length }))` is
plain JavaScript and reads better; a window pays inside a query, here with the sections of several
documents, each ending at its own document's end:

```ts
import { asc, from, lead } from "typesafeql";

declare const headings: readonly { documentId: string; title: string; start: number }[];
declare const lengths: ReadonlyMap<string, number>;

const sections = from(headings)
  .window(
    { partitionBy: (h) => h.documentId, orderBy: asc("start") },
    { next: lead((h) => h.start) },
  )
  .select(({ next, ...heading }) => ({
    ...heading,
    end: next ?? lengths.get(heading.documentId) ?? 0,
  }))
  .toArray();
```

Rows must be objects: regular expression matches are arrays, so name them first,
`from({ match: [...text.matchAll(pattern)] })`.

## Carry a value forward

`lastValue` over a frame open at the start gives each row the last value that is not `null` up to
it, as SQL's `LAST_VALUE(value) IGNORE NULLS`. Return `null` from the selector for a row that
inherits. Without `orderBy` the default frame is the whole partition, so write the frame out:

```ts
import { from, lastValue } from "typesafeql";

const questions = [
  { title: "Look at the picture", instruction: "picture" },
  { title: "What is in it?", instruction: null },
  { title: "Plain question", instruction: "" },
];

const carried = from(questions)
  .window({ frame: [-Infinity, 0] }, { instruction: lastValue((q) => q.instruction) })
  .toArray();
// instructions: "picture", "picture", ""
```

## A heading and the rows up to the next one

Number the segments with a running count of the rows that start one, then group by that number,
SQL's gaps-and-islands. `filter(isHeading, first())` gives the segment's heading, `null` for the
rows before the first heading:

```ts
import { array, count, filter, first, from } from "typesafeql";

const nodes = [
  { kind: "text", value: "preface" },
  { kind: "heading", value: "One" },
  { kind: "text", value: "a" },
  { kind: "heading", value: "Two" },
  { kind: "text", value: "b" },
];
const isHeading = (node: (typeof nodes)[number]) => node.kind === "heading";

const segments = from(nodes)
  .window({ frame: [-Infinity, 0] }, { segment: count(isHeading) })
  .groupBy("segment")
  .agg({ heading: filter(isHeading, first()), values: array((n) => n.value) })
  .select((s) => ({ heading: s.heading?.value ?? null, values: s.values }))
  .toArray();
// [{ heading: null, values: ["preface"] }, { heading: "One", values: ["One", "a"] }, { heading: "Two", values: ["Two", "b"] }]
```
