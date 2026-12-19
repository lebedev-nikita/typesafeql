# Aggregates

## Pick the shape of the result

| You need                                 | Write                                                       | Result                         |
| ---------------------------------------- | ----------------------------------------------------------- | ------------------------------ |
| one row per group, as a query            | `query.groupBy("a", "b").agg({ … })`                        | `Query<{ a, b, …columns }>`    |
| one row per group from nested paths      | `query.groupBy({ country: "customer.country" }).agg({ … })` | `Query<{ country, …columns }>` |
| one row per group of a computed key      | `query.groupBy((row) => ({ k: … })).agg({ … })`             | `Query<{ k, …columns }>`       |
| totals over all rows                     | `query.agg({ … })`                                          | the object, not a query        |
| a `Map` from each key to its totals      | `byKey("col", spec)` or `byKey((row) => key, spec)`         | `Map<key, result>`             |
| an object with every key of a known list | `recordUnsafe(KEYS, "col", spec)` or `(row) => key`         | `Record<key, result>`          |

A **spec** is an aggregate or an object of specs nested to any depth; its result has the same
shape. `groupBy(…).agg` needs an object with at least one column, while `query.agg` also takes a
bare aggregate: `from(rows).agg(count())` is a number. `groupBy` with a function needs an object
key: `(row) => ({ day: row.day })`, never `(row) => row.day`; its properties become columns, and
keys compare structurally, so dates and arrays group by value.

## The aggregates

| Aggregate                                       | Over no rows    | Skips `null` and `undefined` |
| ----------------------------------------------- | --------------- | ---------------------------- |
| `count()`, `count(predicate)`                   | `0`             | not applicable               |
| `sum(value)`                                    | `0`             | yes                          |
| `avg(value)`                                    | `null`          | yes                          |
| `min(value)`, `max(value)` (strings, dates too) | `null`          | yes                          |
| `first()`, `last()`: the whole row              | `null`          | no                           |
| `first(...keys)`, `last(...keys)`: by order     | `null`          | no                           |
| `concat(value, separator?)`                     | `""`            | yes                          |
| `lastValue(value)`: carried ahead in a window   | `null`          | yes                          |
| `array()`, `array(value)`                       | `[]`            | no                           |
| `every(predicate)`, `some(predicate)`           | `true`, `false` | not applicable               |

Every `value` argument (`sum`, `avg`, `min`, `max`, `concat`, `lastValue`, `array`) and key
argument (`byKey`, `recordUnsafe`) accepts a column name, a dotted path (null-safe on absent
intermediates, yielding `null`) or a selector function. Predicates (`count`, `every`, `some`,
`filter`) always take functions.

Modifiers wrap an aggregate or a whole spec:

- `filter(predicate, spec)` folds only the rows the predicate accepts (SQL `FILTER (WHERE …)`);
  `count(predicate)` is the short form for counting.
- `filterNotNull(columns, spec)` folds only the rows whose listed top-level column(s)
  (`"col"` or `["a", "b"]`) are neither `null` nor `undefined` (`FILTER (WHERE c IS NOT NULL)`),
  narrowing those columns' types for `spec` (distributing over unions) while keeping `0`, `""` and
  `false`. Use it instead of a second query with `.notNull(...)` or a type guard inside `filter`.
- `derive(spec, (result) => value)` computes from a result, such as a ratio of two counts. Reach
  for a built-in first: `concat` joins texts, where `derive(array(…), (xs) => xs.join(…))` reads
  worse.
- `aggregate({ init, step, done })` defines a custom aggregate; `done` must return a value that
  later steps do not change, so copy a mutable accumulator.

## Several totals per group in one pass

```ts
import { avg, count, derive, filter, from, max, sum } from "typesafeql";

const tickets = [
  { team: "web", status: "open", hours: 6 },
  { team: "web", status: "closed", hours: 2 },
  { team: "api", status: "closed", hours: 8 },
  { team: "api", status: "open", hours: null },
  { team: "web", status: "closed", hours: 4 },
];

const perTeam = from(tickets)
  .groupBy("team")
  .agg({
    tickets: count(),
    open: count((t) => t.status === "open"),
    hours: sum("hours"),
    meanHours: avg("hours"),
    longest: max("hours"),
    openHours: filter((t) => t.status === "open", sum("hours")),
    closedShare: derive(
      { closed: count((t) => t.status === "closed"), all: count() },
      ({ closed, all }) => closed / all,
    ),
  })
  .where((team) => team.tickets > 1) // HAVING
  .toArray();
// [
//   { team: "web", tickets: 3, open: 1, hours: 12, meanHours: 4, longest: 6, openHours: 6, closedShare: 0.666… },
//   { team: "api", tickets: 2, open: 1, hours: 8, meanHours: 8, longest: 8, openHours: 0, closedShare: 0.5 },
// ]
```

`meanHours` and `longest` are `number | null`: `null` when every value of the group is `null`.
Groups come in order of first appearance; add an `orderBy` for another order. An aggregate column
named like a key column replaces it.

## Nested breakdowns

`byKey` and `recordUnsafe` replace nested `Map`s of counters. `recordUnsafe` fills every key of a known list,
empty ones included, and throws on a key outside it; `byKey` has only the keys that occur. Inside a
spec the row type flows from the query, and reusable aggregates passed into `byKey`, `recordUnsafe`
or `filter` are checked against that row type without hiding its other columns. Standalone
`recordUnsafe(KEYS, "col", count())` (or any spec that needs no row columns) requires that path on
the row and composes directly:

```ts
import { byKey, count, filterNotNull, from, recordUnsafe, sum } from "typesafeql";

const STATUSES = ["open", "closed"] as const;
const PRIORITIES = ["high", "low"] as const;

type Ticket = {
  team: string;
  status: (typeof STATUSES)[number];
  priority: (typeof PRIORITIES)[number] | null;
  hours: number;
};
const tickets: Ticket[] = [
  { team: "web", status: "open", priority: "high", hours: 6 },
  { team: "web", status: "closed", priority: null, hours: 2 },
  { team: "api", status: "closed", priority: "high", hours: 8 },
];

const byStatus = recordUnsafe(STATUSES, "status", count());

const report = from(tickets).agg({
  total: byStatus,
  byTeam: byKey("team", byStatus),
  hoursByPriority: filterNotNull("priority", recordUnsafe(PRIORITIES, "priority", sum("hours"))),
  byTeamAndPriority: byKey(
    "team",
    filterNotNull("priority", recordUnsafe(PRIORITIES, "priority", count())),
  ),
});
// total: { open: 1, closed: 2 }
// byTeam: Map { "web" => { open: 1, closed: 1 }, "api" => { open: 0, closed: 1 } }
// hoursByPriority: { high: 14, low: 0 }
// byTeamAndPriority: Map { "web" => { high: 1, low: 0 }, "api" => { high: 1, low: 0 } }
```

`byKey` gives a `Map`; convert with `Object.fromEntries(report.byTeam)` where a plain object is
needed. For a query of rows rather than a `Map`, use `groupBy`.

## Index a query by key

`toMap` and `toRecord` index a query by a key, keeping the last row of a duplicate key. To keep
every row of a key, group first:

```ts
import { array, from } from "typesafeql";

const events = [
  { user: "ada", at: 1 },
  { user: "ada", at: 5 },
  { user: "alan", at: 3 },
];

const latest = from(events).toMap("user");
// Map { "ada" => { user: "ada", at: 5 }, "alan" => { user: "alan", at: 3 } }
const timesByUser = from(events)
  .groupBy("user")
  .agg({ times: array("at") })
  .toRecord("user", "times");
// { ada: [1, 5], alan: [3] }
```

## Pick one row per group

To keep the best, first or latest row of each key, sort and keep the first row of each key with
`distinct` given the key's columns, as Postgres's `DISTINCT ON`; no reversed sort before `toMap`, no
`!`. To keep every row of a tie, use `whereMax(value, { per })` or `whereMin`, which keep the rows
whose value is the greatest or least of their group; a second call breaks the ties. Inside a spec
beside other totals, `first(asc(…))` gives the row of the least key and `first(desc(…))` the row of
the greatest, ties going to the earliest row. `notNull` drops rows with a `null` column and narrows
its type, where a `where` would need a type guard written by hand.

```ts
import { asc, count, desc, first, from } from "typesafeql";

const questions = [
  { id: "q1", number: "3" },
  { id: "q1", number: "3" },
  { id: "q1", number: "4" },
  { id: null, number: "1" },
  { id: "q2", number: "7" },
  { id: "q2", number: "5" },
];

// For each id, the most frequent number, the smaller one on a tie.
const usual = from(questions)
  .notNull("id")
  .select((q) => ({ id: q.id, number: Number(q.number) }))
  .groupBy("id", "number")
  .agg({ occurrences: count() })
  .orderBy(desc("occurrences"), asc("number"))
  .distinct("id")
  .toMap("id", "number");
// Map { "q1" => 3, "q2" => 5 }

// The same, every candidate kept until the second call breaks the tie.
const usualToo = from(questions)
  .notNull("id")
  .select((q) => ({ id: q.id, number: Number(q.number) }))
  .groupBy("id", "number")
  .agg({ occurrences: count() })
  .whereMax("occurrences", { per: "id" })
  .whereMin("number", { per: "id" })
  .toArray();
// [{ id: "q1", number: 3, occurrences: 2 }, { id: "q2", number: 5, occurrences: 1 }]

const perId = from(questions)
  .notNull("id")
  .groupBy("id")
  .agg({ rows: count(), highest: first(desc((q) => Number(q.number))) })
  .toArray();
// [{ id: "q1", rows: 3, highest: { id: "q1", number: "4" } }, { id: "q2", rows: 2, highest: { id: "q2", number: "7" } }]
```
