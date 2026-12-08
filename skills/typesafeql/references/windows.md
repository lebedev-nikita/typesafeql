# Windows

`query.window(over, columns)` adds columns computed from each row's partition, like SQL
`OVER (PARTITION BY … ORDER BY …)`. It keeps every row and the input order; filter on the new
columns with `where` and sort with `orderBy` afterwards. The columns merge flat into the row, and
later windows and `where`s see them.

`over` has three optional fields:

- `partitionBy: (row) => key`: rows with structurally equal keys form a partition; return an array
  for several columns. Absent: all rows form one partition.
- `orderBy`: a selector, `desc(selector)` or an array of them; ties keep input order.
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

The window functions ignore `frame`. An aggregate's default frame depends on `orderBy`:

- with `orderBy`: `[-Infinity, 0]`, from the start of the partition to the current row, a running
  value. Unlike SQL's default `RANGE` frame, rows tied in `orderBy` are not folded together: the
  running total of the first of two tied rows excludes the second.
- without `orderBy`: the whole partition, the same value on every row of it.

Over the whole partition and over frames open at the start, the cost is linear; any other frame
folds n × its width rows.

## Top-N per group, ties included

`rank` keeps every row tied for a place; `rowNumber` keeps exactly N rows per partition:

```ts
import { desc, from, rank } from "typesafeql";

const sales = [
  { region: "north", month: 1, rep: "ann", amount: 50 },
  { region: "north", month: 1, rep: "bob", amount: 70 },
  { region: "north", month: 1, rep: "cat", amount: 70 },
  { region: "south", month: 1, rep: "dan", amount: 40 },
  { region: "north", month: 2, rep: "ann", amount: 60 },
];

const best = from(sales)
  .window(
    { partitionBy: (s) => [s.region, s.month], orderBy: desc((s) => s.amount) },
    { place: rank() },
  )
  .where((s) => s.place === 1)
  .select((s) => [s.region, s.month, s.rep])
  .toArray();
// [["north", 1, "bob"], ["north", 1, "cat"], ["south", 1, "dan"], ["north", 2, "ann"]]
```

## Running totals, previous rows and moving averages

```ts
import { avg, from, lag, sum } from "typesafeql";

const daily = [
  { day: "2026-01-01", visits: 10 },
  { day: "2026-01-02", visits: 14 },
  { day: "2026-01-03", visits: 9 },
  { day: "2026-01-04", visits: 15 },
];

const trend = from(daily)
  .window(
    { orderBy: (d) => d.day },
    { total: sum((d) => d.visits), previous: lag((d) => d.visits) },
  )
  .window({ orderBy: (d) => d.day, frame: [-1, 0] }, { moving: avg((d) => d.visits) })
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

`lead` gives the next row's value, such as the start of the following heading:

```ts
import { from, lead } from "typesafeql";

declare const headings: readonly { title: string; start: number }[];
declare const text: string;

const sections = from(headings)
  .window({ orderBy: (h) => h.start }, { next: lead((h) => h.start) })
  .select(({ next, ...heading }) => ({ ...heading, end: next ?? text.length }))
  .toArray();
```
