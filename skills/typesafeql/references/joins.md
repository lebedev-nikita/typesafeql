# Joins

## Pick the join

| Operator        | Rows out                                    | A row without a match | What it adds under the alias         |
| --------------- | ------------------------------------------- | --------------------- | ------------------------------------ |
| `join`          | one per match                               | dropped               | the matching row                     |
| `leftJoin`      | one per match                               | kept once             | the matching row, or `null`          |
| `joinMany`      | exactly one per row                         | kept                  | the array of matches, `[]` when none |
| `joinOne`       | exactly one per row                         | kept, with `null`     | the match if only one, else `null`   |
| `joinOneUnsafe` | exactly one per row                         | throws a `RangeError` | the matching row; several also throw |
| `zip`           | one per row, matched by position            | kept                  | the element, `null` past the end     |
| `zipUnsafe`     | one per row, matched by position            | throws past the end   | the element at the same position     |
| `semiJoin`      | the rows that have a match, unchanged, once | dropped               | nothing                              |
| `antiJoin`      | the rows that have no match, unchanged      | kept                  | nothing                              |
| `crossJoin`     | one per element of the source               | not applicable        | the element                          |

`join`, `leftJoin`, `joinMany`, `joinOne` and `joinOneUnsafe` take a sources object
`{ alias: source }` and then the condition in one of three forms:

- column names: `"id"` for a column of that name on both sides, or pairs `{ productId: "id" }` of
  a column of the row and one of the other row, several pairs for a composite key. They reach the
  row's own columns only; a column of a joined side, `row.order.customerId`, needs a selector;
- two key selectors, `(row) => key` and `(other) => key`;
- one predicate `(row, other) => boolean`, for conditions other than equality.

`joinMany`, `joinOne` and `joinOneUnsafe` take `{ select: (other) => value }` last, to put that
value of each match under the alias instead of the whole row: `string[]` from `joinMany` where
`.map((f) => f.quote)` followed it. `semiJoin` and `antiJoin` take the source bare, with no alias,
and work on rows of any type. A
source is any iterable: an array, a `Set`, another query. Iterating a `Map` gives `[key, value]`
tuples; `entries(map)` gives `{ key, value }` rows instead. For two collections where both sides'
unmatched rows matter, read [diffs](diffs.md).

## Replace a lookup Map

`new Map(products.map((p) => [p.id, p]))` followed by `productsById.get(line.productId)` inside
`lines.map` becomes a join, which builds the same index once per run:

```ts
import { from } from "typesafeql";

type Product = { id: number; name: string };
declare const products: readonly Product[];
declare const lines: readonly { productId: number; qty: number }[];

const named = from(lines)
  .leftJoin({ product: products }, { productId: "id" })
  .select(({ product, ...line }) => ({ ...line, name: product?.name ?? "unknown" }))
  .toArray();
```

Use `leftJoin` to keep lines whose product is missing and `join` to drop them; `join` also types
`product` without `| null`, which a `where` after a `leftJoin` does not. Where `Map.get` returned
the last of several products with one id, the join gives one row per product: make the joined key
unique first, or use `joinMany`.

Where the lookup is not part of a pass over rows, such as a value read in a render function or a
loop over fields, keep the index and build it with `toIndex`: its keys compare structurally, so a
composite key needs no string glued from its parts.

```ts
import { from } from "typesafeql";

declare const markRows: readonly { place: number; field: string; value: string }[];

const marks = from(markRows).toIndex(
  (m) => [m.place, m.field],
  (m) => m.value,
);
const height = marks.get([3, "height"]); // string | null
```

When the code asserted the match, `productsById.get(line.productId)!`, a missing product was an
error, and `join` would turn it into a silently dropped line. Use `joinOneUnsafe`: it types
`product` without `| null` and throws a `RangeError` naming the key on a line with no product or
several. `joinOne` gives such a line `null` instead, once, where `leftJoin` repeats it per match:

```ts
import { from } from "typesafeql";

declare const products: readonly { id: number; name: string }[];
declare const lines: readonly { productId: number; qty: number }[];

const named = from(lines)
  .joinOneUnsafe({ product: products }, { productId: "id" }, { select: (p) => p.name })
  .select(({ product, qty }) => ({ name: product, qty }))
  .toArray();
```

Where several rows share a key and the first should win, as `find` returns it, join the source
with one row per key, `from(source).distinct(key)`, first in the source's order:

```ts
import { from } from "typesafeql";

const annotations = [
  { id: "a", text: "first" },
  { id: "a", text: "second" },
];
const edits = [{ annotationId: "a" }, { annotationId: "b" }];

const previous = from(edits)
  .joinOne(
    { previous: from(annotations).distinct("id") },
    { annotationId: "id" },
    { select: (annotation) => annotation.text },
  )
  .select((edit) => edit.previous)
  .toArray();
// ["first", null]
```

## Name every side of a multi-way join

Start from a sources object so every side has an alias, and select the columns at the end. The
keys are columns of the joined sides, so they take selectors:

```ts
import { from } from "typesafeql";

declare const lines: readonly { orderId: number; qty: number }[];
declare const orders: readonly { id: number; customerId: number }[];
declare const customers: readonly { id: number; name: string }[];

const rows = from({ line: lines })
  .join(
    { order: orders },
    ({ line }) => line.orderId,
    (order) => order.id,
  )
  .join(
    { customer: customers },
    ({ order }) => order.customerId,
    (customer) => customer.id,
  )
  .select(({ line, order, customer }) => ({
    order: order.id,
    customer: customer.name,
    qty: line.qty,
  }))
  .toArray();
```

Joining the same collection twice needs two aliases, such as `{ author: users }` and
`{ reviewer: users }`.

## Nest one-to-many with joinMany

`joinMany` replaces `.filter` inside `.map`. A query is a source too, so nesting composes; a
composite key is several pairs of columns, or an array from a selector:

```ts
import { from } from "typesafeql";

const runs = [{ id: "r1" }, { id: "r2" }];
const cases = [
  { runId: "r1", caseId: "a", label: "A" },
  { runId: "r1", caseId: "b", label: "B" },
  { runId: "r2", caseId: "a", label: "A2" },
];
const tags = [
  { runId: "r1", caseId: "a", tag: "x" },
  { runId: "r1", caseId: "a", tag: "y" },
  { runId: "r2", caseId: "a", tag: "z" },
];

const tagged = from(cases)
  .joinMany({ tags }, { runId: "runId", caseId: "caseId" }, { select: (t) => t.tag })
  .select((c) => ({ label: c.label, runId: c.runId, tags: c.tags }));

const nested = from(runs).joinMany({ cases: tagged }, { id: "runId" }).toArray();
// [
//   { id: "r1", cases: [{ label: "A", runId: "r1", tags: ["x", "y"] }, { label: "B", runId: "r1", tags: [] }] },
//   { id: "r2", cases: [{ label: "A2", runId: "r2", tags: ["z"] }] },
// ]
```

## Join on a condition

One predicate of both rows matches ranges, overlaps and any other condition. It runs for every pair
of rows:

```ts
import { from } from "typesafeql";

const questions = [
  { id: "q1", start: 0, end: 10 },
  { id: "q2", start: 10, end: 20 },
];
const fragments = [
  { id: "f1", start: 1, end: 4 },
  { id: "f2", start: 12, end: 15 },
  { id: "f3", start: 8, end: 12 },
];

const located = from({ fragment: fragments })
  .leftJoin(
    { question: questions },
    ({ fragment }, question) => fragment.start >= question.start && fragment.end <= question.end,
  )
  .select(({ fragment, question }) => [fragment.id, question?.id ?? null])
  .toArray();
// [["f1", "q1"], ["f2", "q2"], ["f3", null]]

const perQuestion = from(questions)
  .joinMany({ fragments }, (q, f) => f.start >= q.start && f.end <= q.end)
  .select((q) => [q.id, q.fragments.map((f) => f.id)])
  .toArray();
// [["q1", ["f1"]], ["q2", ["f2"]]]
```

When the condition contains an equality, an inner `join` on that key followed by a `where` for the
rest costs one lookup per row instead of a pass over the other side.

## Keep or drop rows by existence

`semiJoin` replaces `filter` against a `Set` of ids, `antiJoin` its negation:

```ts
import { from } from "typesafeql";

const users = [
  { id: 1, name: "Ada" },
  { id: 2, name: "Linus" },
];
const sessions = [{ userId: 1 }, { userId: 1 }];

const active = from(users).semiJoin(sessions, { id: "userId" }).toArray();
// [{ id: 1, name: "Ada" }], once however many sessions match
const idle = from(users).antiJoin(sessions, { id: "userId" }).toArray();
// [{ id: 2, name: "Linus" }]
```

## Unnest with crossJoin

A function of the row as the source pairs each row with the elements of its own array, like
`flatMap` that keeps the parent; a row with an empty array is dropped:

```ts
import { from } from "typesafeql";

const posts = [
  { id: 1, tags: ["ts", "sql"] },
  { id: 2, tags: [] as string[] },
];

const postTags = from(posts)
  .crossJoin({ tag: (post) => post.tags })
  .select(({ id, tag }) => ({ id, tag }))
  .toArray();
// [{ id: 1, tag: "ts" }, { id: 1, tag: "sql" }]
```

One `crossJoin` per level flattens deeper nesting, every row keeping the columns of its parents,
where nested `flatMap`s would copy them by hand:
`from(dossiers).crossJoin({ document: (d) => d.documents }).crossJoin({ fragment: (r) => r.document.fragments })`.

A plain source pairs every row with every element: `from({ size: sizes }).crossJoin({ color: colors })`.
For unordered pairs of one collection, each pair once, number the rows and join them to themselves:

```ts
import { from, rowNumber } from "typesafeql";

const items = [{ name: "a" }, { name: "b" }, { name: "c" }];

const numbered = from(items).window({ i: rowNumber() });
const pairs = numbered
  .crossJoin({ other: numbered })
  .where((pair) => pair.i < pair.other.i)
  .select((pair) => [pair.name, pair.other.name])
  .toArray();
// [["a", "b"], ["a", "c"], ["b", "c"]]
```

## Match two lists by position with zip

`zip({ alias: source })` pairs each row with the element at the same position, as a join on the
ordinal. Every row stays, with `null` under the alias once the source has run out, typed so, and
the source's elements past the last row are ignored; add `.notNull(alias)` to stop at the shorter
side. `zipUnsafe` throws a `RangeError` when the lengths differ instead, and types the element
without `null`:

```ts
import { from } from "typesafeql";

const first = [{ answer: "a1" }, { answer: "a2" }];
const second = [{ verdict: "yes" }, { verdict: "no" }];

const compared = from(first)
  .zip({ reread: second })
  .select((row) => [row.answer, row.reread?.verdict ?? null])
  .toArray();
// [["a1", "yes"], ["a2", "no"]]
```
