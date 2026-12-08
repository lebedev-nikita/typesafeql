# Aggregates

## Pick the shape of the result

| You need                                 | Write                                            | Result                      |
| ---------------------------------------- | ------------------------------------------------ | --------------------------- |
| one row per group, as a query            | `query.groupBy("a", "b").agg({ … })`             | `Query<{ a, b, …columns }>` |
| one row per group of a computed key      | `query.groupBy((row) => ({ k: … })).agg({ … })`  | `Query<{ k, …columns }>`    |
| totals over all rows                     | `query.agg({ … })`                               | the object, not a query     |
| a `Map` from each key to its totals      | `byKey((row) => key, spec)` inside a spec        | `Map<key, result>`          |
| an object with every key of a known list | `record(KEYS, (row) => key, spec)` inside a spec | `Record<key, result>`       |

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
| `array()`, `array(value)`                       | `[]`            | no                           |
| `every(predicate)`, `some(predicate)`           | `true`, `false` | not applicable               |

Modifiers wrap an aggregate or a whole spec:

- `filter(predicate, spec)` folds only the rows the predicate accepts (SQL `FILTER (WHERE …)`);
  `count(predicate)` is the short form for counting.
- `derive(spec, (result) => value)` computes from a result, such as a ratio of two counts.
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
    hours: sum((t) => t.hours),
    meanHours: avg((t) => t.hours),
    longest: max((t) => t.hours),
    openHours: filter(
      (t) => t.status === "open",
      sum((t) => t.hours),
    ),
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

`byKey` and `record` replace nested `Map`s of counters. `record` fills every key of a known list,
empty ones included, and throws on a key outside it; `byKey` has only the keys that occur. Inside a
spec the row type flows from the query, so annotate the row only in a spec defined on its own:

```ts
import { byKey, count, from, record } from "typesafeql";

const STATUSES = ["open", "closed"] as const;
const PRIORITIES = ["high", "low"] as const;

type Ticket = {
  team: string;
  status: (typeof STATUSES)[number];
  priority: (typeof PRIORITIES)[number];
};
const tickets: Ticket[] = [
  { team: "web", status: "open", priority: "high" },
  { team: "web", status: "closed", priority: "low" },
  { team: "api", status: "closed", priority: "high" },
];

const byStatus = record(STATUSES, (t: Ticket) => t.status, count());

const report = from(tickets).agg({
  total: byStatus,
  byTeam: byKey((t) => t.team, byStatus),
  byTeamAndPriority: byKey(
    (t) => t.team,
    record(PRIORITIES, (t) => t.priority, count()),
  ),
});
// total: { open: 1, closed: 2 }
// byTeam: Map { "web" => { open: 1, closed: 1 }, "api" => { open: 0, closed: 1 } }
// byTeamAndPriority: Map { "web" => { high: 1, low: 1 }, "api" => { high: 1, low: 0 } }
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

const latest = from(events).toMap((e) => e.user);
// Map { "ada" => { user: "ada", at: 5 }, "alan" => { user: "alan", at: 3 } }
const timesByUser = from(events)
  .groupBy("user")
  .agg({ times: array((e) => e.at) })
  .toRecord(
    (group) => group.user,
    (group) => group.times,
  );
// { ada: [1, 5], alan: [3] }
```
