# Joins

## Pick the join

| Operator    | Rows out                                    | A row without a match | What it adds under the alias         |
| ----------- | ------------------------------------------- | --------------------- | ------------------------------------ |
| `join`      | one per match                               | dropped               | the matching row                     |
| `leftJoin`  | one per match                               | kept once             | the matching row, or `null`          |
| `joinMany`  | exactly one per row                         | kept                  | the array of matches, `[]` when none |
| `semiJoin`  | the rows that have a match, unchanged, once | dropped               | nothing                              |
| `antiJoin`  | the rows that have no match, unchanged      | kept                  | nothing                              |
| `crossJoin` | one per element of the source               | not applicable        | the element                          |

`join`, `leftJoin` and `joinMany` take a sources object `{ alias: source }` and then either two key
selectors, `(row) => key` and `(other) => key`, or one predicate `(row, other) => boolean`.
`semiJoin` and `antiJoin` take the source bare, with no alias, and work on rows of any type. A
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
  .leftJoin(
    { product: products },
    (line) => line.productId,
    (product) => product.id,
  )
  .select(({ product, ...line }) => ({ ...line, name: product?.name ?? "unknown" }))
  .toArray();
```

Use `leftJoin` to keep lines whose product is missing and `join` to drop them; `join` also types
`product` without `| null`, which a `where` after a `leftJoin` does not. Where `Map.get` returned
the last of several products with one id, the join gives one row per product: make the joined key
unique first, or use `joinMany`.

## Name every side of a multi-way join

Start from a sources object so every side has an alias, and select the columns at the end:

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
composite key is an array:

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
  .joinMany(
    { tags },
    (c) => [c.runId, c.caseId],
    (t) => [t.runId, t.caseId],
  )
  .select((c) => ({ label: c.label, runId: c.runId, tags: c.tags.map((t) => t.tag) }));

const nested = from(runs)
  .joinMany(
    { cases: tagged },
    (run) => run.id,
    (c) => c.runId,
  )
  .toArray();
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

const active = from(users)
  .semiJoin(
    sessions,
    (user) => user.id,
    (session) => session.userId,
  )
  .toArray();
// [{ id: 1, name: "Ada" }], once however many sessions match
const idle = from(users)
  .antiJoin(
    sessions,
    (user) => user.id,
    (session) => session.userId,
  )
  .toArray();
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

A plain source pairs every row with every element: `from({ size: sizes }).crossJoin({ color: colors })`.
