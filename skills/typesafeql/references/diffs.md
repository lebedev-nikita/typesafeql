# Diffs

`fullJoin` keeps every row of both sides (SQL `FULL OUTER JOIN`). It is a top-level function, not a
method, and both sides are sources objects with one alias each, different from each other. It
takes two key selectors, or one predicate of both rows for a condition.

Each row has both aliases. A row without a match has `null` on the other side, so the row type is a
union, and checking one side for `null` proves the other side present: no `!` and no `?.` after the
check. Rows come in left order, each with its matches, then the right rows nothing matched.

## Added, removed and changed rows

```ts
import { fullJoin } from "typesafeql";

type Price = { sku: string; price: number };
const before: Price[] = [
  { sku: "a", price: 10 },
  { sku: "b", price: 20 },
  { sku: "c", price: 30 },
];
const after: Price[] = [
  { sku: "b", price: 25 },
  { sku: "c", price: 30 },
  { sku: "d", price: 40 },
];

const changes = fullJoin(
  { before },
  { after },
  (b) => b.sku,
  (a) => a.sku,
)
  .select((row) =>
    row.before === null
      ? { kind: "added", sku: row.after.sku, from: null, to: row.after.price }
      : row.after === null
        ? { kind: "removed", sku: row.before.sku, from: row.before.price, to: null }
        : { kind: "changed", sku: row.after.sku, from: row.before.price, to: row.after.price },
  )
  .where((change) => change.from !== change.to)
  .toArray();
// [
//   { kind: "removed", sku: "a", from: 10, to: null },
//   { kind: "changed", sku: "b", from: 20, to: 25 },
//   { kind: "added", sku: "d", from: null, to: 40 },
// ]
```

Decide "changed" by comparing fields: `row.before !== row.after` compares object identity and is
true for every matched pair. A key that occurs twice on one side
pairs with each match on the other side, so make keys unique on both sides first, for example with
`groupBy` or `toMap`, when the diff must have one row per key.

## Only one direction

For rows of one side with no match on the other, `antiJoin` is shorter and keeps the row type
plain:

```ts
import { from } from "typesafeql";

declare const before: readonly { sku: string }[];
declare const after: readonly { sku: string }[];

const removed = from(before)
  .antiJoin(
    after,
    (b) => b.sku,
    (a) => a.sku,
  )
  .toArray();
```
