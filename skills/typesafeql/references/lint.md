# Lint rules

`typesafeql/oxlint` is an oxlint JS plugin, also loadable in ESLint 9, with five rules: four that
find hand-written code the library replaces, and `prefer-path` to shorten trivial field-reading
selectors inside TypesafeQL queries. A diagnostic names its rule as `typesafeql(prefer-join)` in
oxlint and `typesafeql/prefer-join` in ESLint.

## Act on a diagnostic

Rewrite the reported code as a query; the rule tells which operator, the message names the
collections:

| Rule and message                                                                                                               | Rewrite with                                                                                                   | Read                        |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `prefer-join`: "a join written as a nested scan"                                                                               | the operator in the message: `leftJoin` for `find`, `joinMany` for `filter`                                    | [joins](joins.md)           |
| `prefer-join`: "an index built to look rows up"                                                                                | a join on the collection the index was built from; delete the index                                            | [joins](joins.md)           |
| `prefer-join`: "a key glued into a string"                                                                                     | a join on columns `{ a: "x", b: "y" }` or an array key `(row) => [row.a, row.b]`; `toIndex` where no join fits | [joins](joins.md)           |
| `prefer-join`: "indexes read for every row"                                                                                    | one join per index named, on the collection each was built from                                                | [joins](joins.md)           |
| `prefer-join`: "a join on the position"                                                                                        | `zip`, or `zipUnsafe` where the code asserted the row with `!`                                                 | [joins](joins.md)           |
| `prefer-join`: "a join written as nested loops"                                                                                | `join`, or `leftJoin` or `joinMany` to keep rows without a match                                               | [joins](joins.md)           |
| `prefer-join`: "asserts that every row … has its match"                                                                        | `joinOneUnsafe`, which throws like the `!` or `throw` it replaces; never `join`                                | [joins](joins.md)           |
| `prefer-group-by`: "keeps totals per key by hand"                                                                              | `groupBy(…).agg({ … })`, or `agg(byKey(…))` or `agg(recordUnsafe(…))` for a Map or object                      | [aggregates](aggregates.md) |
| `prefer-group-by`: "keyed by values glued into a string"                                                                       | `groupBy` on those values with `array()` for the rows, or `byKey` with an array key                            | [aggregates](aggregates.md) |
| `prefer-agg`: "separate passes compute totals"                                                                                 | one `from(rows).agg({ … })` with an aggregate per total                                                        | [aggregates](aggregates.md) |
| `prefer-window`: "within a group of equal …"                                                                                   | `window` with `partitionBy` on that column and `lag` or `lead`                                                 | [windows](windows.md)       |
| `prefer-window`: "the best rows of each group"                                                                                 | `whereMax(…, { per: … })` or `whereMin`; `orderBy(desc(…)).distinct(…)` without ties                           | [windows](windows.md)       |
| `prefer-window`: "sorts … to pick its first row"                                                                               | `orderBy(desc(…)).distinct(…)`, `first(desc(…))` inside `agg`, or `whereMax` to keep ties                      | [aggregates](aggregates.md) |
| `prefer-path`: "only reads a column or path" / "key selectors only read columns or paths" / "Both sides join on the same path" | the column name, dotted path (`"customer.country"`), path map or join key object named in the message          | [SKILL.md](../SKILL.md)     |

The rules see the shape of the code, not its types or its purpose, so check the report against the
fit test of the skill before rewriting; expect about one report in five to stay as it is.
`prefer-join` reports a search only when it matches on a key, and leaves alone a search on
ranges or membership, a split over a list of keys, and a miss that throws the author's own error.
No rule reports a `let` that carries a value from row to row, which most often is plain loop
state; where it carries the last value present forward, `lastValue` in a window states it (read
[windows](windows.md)). Before keeping a `// oxlint-disable-next-line` comment after upgrading the
plugin, run
`oxlint --report-unused-disable-directives`: a newer version may no longer report the line.
Keep the code and silence the rule on that line, with the reason, when it is a hot loop over large
data, a render or layout path, a test that must fail on a missing row, or an algorithm that only
looks like a join:

```ts
declare const samples: readonly { bucket: number; value: number }[];
const histogram = new Map<number, number>();

// Hot path: called per frame.
// oxlint-disable-next-line typesafeql/prefer-group-by
for (const s of samples) histogram.set(s.bucket, (histogram.get(s.bucket) ?? 0) + s.value);
```

The diagnostic is gone when the code no longer has the reported shape; run the project's lint
command to confirm.

Judge a rewrite by what it removes, not by its length: `!` after lookups, keys glued into
strings, several passes over one collection. With a formatter's line width of 80, a join with two
key selectors takes five lines where a `Map` index and its `get` took two or three, so a rewrite
that removes none of these is longer and no better; keep the code.

## Find where the library applies

To list the candidates in a codebase, run the rules over it. In a project that lints with oxlint,
add the plugin and the rules to its configuration (`.oxlintrc.json`, or the `lint` block of a
Vite+ `vite.config.ts`):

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

Keep the rules at `warn`: set to `error`, every report the fit test rejects becomes a disable
comment. Turn them off with `overrides` for code the library does not suit as a whole: tests, which
look rows up one at a time to check each and fail on a missing one, and rendering hot paths:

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

`typesafeql/oxlint` exports the same object as `recommended`, for `extends` in `oxlint.config.ts`
or to spread into a Vite+ `lint` block. Options: `prefer-join` takes `{ "semiJoins": true }` to
also report a `filter` that searches another collection (`semiJoin`, `antiJoin`), and `prefer-agg`
takes `{ "min": 2 }` to report two passes rather than three.

The rules report neither full-join diffs nor ranking and top-N per group; find those by reading.
