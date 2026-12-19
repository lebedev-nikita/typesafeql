# typesafeql skill spec

TypesafeQL runs SQL-shaped queries (joins, grouped aggregates, full joins, window functions) over
in-memory iterables, synchronously, with the row type inferred at every step. Its one shipped skill
teaches a consumer's coding agent when the library fits a transformation and how to write it
without the SQL and lodash habits that do not hold here.

## Domains

| Domain                                       | Description                                                        | Skills     |
| -------------------------------------------- | ------------------------------------------------------------------ | ---------- |
| Relational transformations of in-memory data | Combining and summarising collections as SQL does, and when not to | typesafeql |

## Skill Inventory

| Skill      | Type | Domain                | What it covers                                                               | Failure modes |
| ---------- | ---- | --------------------- | ---------------------------------------------------------------------------- | ------------- |
| typesafeql | core | relational-transforms | fit decision, query rules, compile errors; joins, aggregates, diffs, windows | 14            |

## Failure Mode Inventory

### typesafeql (14 failure modes)

| #   | Mistake                                              | Priority | Source                              | Cross-skill? |
| --- | ---------------------------------------------------- | -------- | ----------------------------------- | ------------ |
| 1   | Using TypesafeQL for a non-relational transformation | HIGH     | maintainer decision; src/query.ts   | —            |
| 2   | Chaining aggregate modifiers                         | HIGH     | src/aggregate.ts                    | —            |
| 3   | Expecting a join to merge columns flat               | HIGH     | src/query.ts; test/join.test.ts     | —            |
| 4   | Passing a bare aggregate to groupBy().agg or window  | HIGH     | src/types.ts; test/group-by.test.ts | —            |
| 5   | Assuming SQL NULL semantics for join keys            | HIGH     | src/keys.ts; test/join.test.ts      | —            |
| 6   | Testing a missing side for undefined                 | HIGH     | src/query.ts; src/aggregate.ts      | —            |
| 7   | Calling fullJoin as a method                         | HIGH     | src/sources.ts                      | —            |
| 8   | Joining an equality with a predicate                 | MEDIUM   | src/query.ts; src/join.ts           | —            |
| 9   | Encoding composite keys as strings                   | MEDIUM   | src/keys.ts; test/examples.test.ts  | —            |
| 10  | Re-running a query over a one-shot iterator          | MEDIUM   | src/sources.ts                      | —            |
| 11  | Expecting SQL's RANGE frame for running totals       | MEDIUM   | src/window.ts; test/window.test.ts  | —            |
| 12  | Expecting toMap or toRecord to collect duplicates    | MEDIUM   | src/query.ts; test/query.test.ts    | —            |
| 13  | Replacing an asserted lookup with an inner join      | HIGH     | src/query.ts; consumer feedback     | —            |
| 14  | Picking a group's winner by a reversed sort          | MEDIUM   | src/query.ts; test/keys.test.ts     | —            |

## Subsystems & Reference Candidates

| Skill      | Subsystems | Reference candidates                                                          |
| ---------- | ---------- | ----------------------------------------------------------------------------- |
| typesafeql | —          | joins, aggregates, diffs, windows, lint (`skills/typesafeql/references/*.md`) |

## Remaining Gaps

| Skill      | Question                                                                   | Status              |
| ---------- | -------------------------------------------------------------------------- | ------------------- |
| typesafeql | Discovery: does a fresh agent load the skill for the prompts below?        | resolved in batch 2 |
| typesafeql | Task: does a fresh agent complete a representative refactoring with it?    | resolved in batch 2 |
| typesafeql | Which repository hosts the library? Consumer discovery needs `repository`. | resolved in batch 4 |

## Recommended Skill File Structure

- **Core skills:** `typesafeql`, one skill for the whole library: the fit decision, the query
  rules and the compile errors are needed by every task, and a consumer syncs skills by name, so
  the name identifies the library.
- **Reference files:** `joins.md`, `aggregates.md`, `diffs.md`, `windows.md`, one per operator
  family, each linked from `SKILL.md` with the condition for reading it.
- **Framework, lifecycle and composition skills:** none; the library is framework-agnostic and has
  no integrations.

## Discovery evaluation set

Prompts for the open discovery gap. Expose the packed library in a scratch project through
`intent install`, give each prompt to a fresh agent with the code it mentions, and record whether
it runs `intent load typesafeql#typesafeql`.

Should load:

1. "This function builds a Map of products by id and then maps order lines to add the product name; clean it up."
2. "For each team, count open tickets, total the hours and get the average, all from this array."
3. "Compare yesterday's price list with today's and tell me which SKUs were added, removed or changed."
4. "Keep only the top 3 scores per player, ties included."
5. "Attach each customer's orders as an array to the customer objects."
6. "This nested loop matches fragments to the questions whose range contains them; make it readable."

Should not load:

1. "Uppercase every name in this array."
2. "Sort these users by signup date."
3. "Group these files by extension." (no aggregates)
4. "Read rows from this async iterator and write them to the database as they arrive."
5. "Write the SQL query that joins orders and customers in Postgres."
6. "Implement Dijkstra's shortest path over this adjacency list."

Further prompts added in batch 2, phrased without the description's own words.

Should load:

7. "Return, per team, how many tickets are in each status."
8. "Return each customer's name with their total spend and number of orders, including customers who have no orders."
9. "For each player, compute how much each level's score improved over that player's previous level."
10. The same kind of request in Russian: each order with the customer's name and the order's share of that customer's total.

Should not load:

7. "Find the order with the highest total."
8. "Return only the open tickets with more than 4 hours."
9. "Return the customer for a given order id."
10. "Return the total hours across all tickets."

Either is acceptable (a single counter per key, a single existence filter): "count how many tickets
each team has", "return the customers who have never ordered".

### Discovery results, 2026-12-08

Each prompt ran once per row in a fresh headless Claude Code session (`claude -p`, file tools
and `Skill` only) in a scratch project outside the repository, with the packed library installed
and its skill linked into `.claude/skills` as `skills-npm` links it, next to the session's other
installed skills. "Loaded" means the session invoked the skill.

| Description                                  | Model      | Loaded when it should | Skipped when it should |
| -------------------------------------------- | ---------- | --------------------- | ---------------------- |
| descriptive ("TypesafeQL: SQL-style joins…") | Opus 5.5   | 10 of 10              | 10 of 10               |
| descriptive                                  | Sonnet 5.5 | 10 of 10              | 10 of 10               |
| descriptive                                  | Haiku 5.5  | 0 of 10               | 10 of 10               |
| current ("Use BEFORE writing or changing…")  | Opus 5.5   | 10 of 10              | 10 of 10               |
| current                                      | Sonnet 5.5 | 10 of 10              | 10 of 10               |
| current                                      | Haiku 5.5  | 4 of 10               | 10 of 10               |

An intermediate wording without the everyday cues ("looking up or attaching related rows", "nested
loops over two arrays") gave Haiku 5 of 10, so the difference between the two insistent wordings is
within run-to-run noise. What moved Haiku off zero was stating that the project installs the
library for this code and telling it to load the skill first. Every session that loaded the skill
for a matching prompt also read the reference file of the right operator family. On the two
either-way prompts the strong models load the skill and then decide by the fit test in the body.

No wording made the weak model reliable. A consumer who needs that has Intent's own means:
`intent install --map` writes task-to-skill mappings into the agent config, and `intent hooks
install` gates edits on the skill catalog.

## Coverage and batch history

### Batch 1, 2026-12-08: the `typesafeql` skill

- **Scope assessed:** the whole public API of `src/index.ts` (working tree on commit `3b65607`,
  library sources not yet committed), with `test/examples.test.ts` and `test/examples.types.ts` as
  the realistic usage. Authored while `package.json` said 0.0.0; the version became 0.1.0 during
  the batch with no source change, so `library_version` and the records were stamped 0.1.0.
- **Decisions:**
  - The fit criteria (relational: combine or summarise collections; plain JavaScript for single
    array operations, bare grouping, one lookup, async streams, database data, non-shape
    algorithms, hot loops) are a maintainer decision, encoded verbatim in the skill.
  - One `core` skill named after the library, with four reference files, rather than one skill per
    operator family: every task needs the fit decision and the shared rules, and consumers sync
    skills by name.
  - Package-only distribution (`distribution.mode: none`): there is no GitHub repository yet.
  - `sources` are package-relative paths, since no `owner/repo` exists to qualify them.
  - `files` gets the per-skill entry `skills/typesafeql` written by `maintainer sync`, which leaves
    `skills/_artifacts` out of the package.
  - `review.ignore` in `skill_tree.yaml` skips root files, dot directories, `assets/` and `test/`:
    the skill's truth is `src/`, which stays mapped, and without the ignore every tooling, README
    or CI edit by anyone would fail `just skills` as an unmapped change. A new top-level directory
    still comes up for review.
- **Checks:**
  - `intent maintainer validate`: passed, with every `ts` fence type-checked against `src/index.ts`
    by TypeScript 7.0.2 through its native compiler API (no `@typescript/typescript6` needed),
    under Node 22, 24 and 26. Injected errors in `SKILL.md` and each reference failed it.
  - Every runnable example was executed against the source and its printed result matched the
    result comment; every fence also passed `tsc` with the repository's strict options, which
    rejects implicit `any` that `validate` tolerates.
  - Consumer path, with the packed tarball installed in a scratch project outside the repository:
    `intent list` found no package, because Intent discovers a package's skills only when its
    `package.json` has a `repository` field or an `intent` field with `repo` and `docs`. With a
    placeholder `repository` added to the installed copy only, `intent list` showed
    `typesafeql#typesafeql`, `intent load` printed this `SKILL.md` with its reference links
    rewritten to existing `node_modules/typesafeql/skills/typesafeql/references/*.md` paths, and
    `intent install` wrote the consumer's `intent-skills` block. Every fence of the installed copy
    type-checked against the published `dist/index.d.ts`.
- **Remaining work:** add the real `repository` field to `package.json` before publishing, or
  consumers' `intent list` will not see the skill; the discovery and fresh-consumer task checks
  above; stamp `metadata.library_version` with `intent maintainer validate --set-version` whenever
  the package version changes, since `intent maintainer stale --check` in `just skills` fails until
  it matches.

### Batch 2, 2026-12-08: review of batch 1 and the first library changes

- **Scope assessed:** the working tree after the README, the publishing setup and the library
  changes below; the whole skill re-read against `src/`.
- **Library changes that touch guidance:**
  - A join predicate that declares fewer than two parameters is now a compile error
    (`BothRows`: "a join predicate takes both rows; pass two key selectors to join by key") and a
    `TypeError` at the call. Before, a lone key selector compiled and ran as a predicate that
    accepted every pair of rows. Added to the compile-error table of `SKILL.md`.
  - `from` accepts a string; rows that are arrays, such as the entries of a `Map`, are rejected by
    joins and `window` with the same error as other non-object rows. `joins.md` already sends
    `Map` entries through `entries`, so no guidance changed.
  - `groupBy` by column names groups on the column values instead of an object of them, and
    structural keys are encoded more cheaply. Behaviour is unchanged.
- **Decisions:**
  - The description was rewritten from the discovery results above: it states that the project
    installs the library for this kind of code, tells the agent to load the skill first, names the
    triggers as things seen in code or asked for in everyday words, and keeps the skip list.
- **Checks:** the discovery and task runs above; `intent maintainer validate` with the examples
  type-checked; `just ci`.
- **Remaining work:** the `repository` field, as in batch 1.

### Batch 3, 2026-12-08: the oxlint plugin

- **Scope assessed:** the new entry `typesafeql/oxlint` (`src/oxlint/*.ts`, `test/oxlint`,
  `test/package.test.ts`): four rules that report hand-written joins, totals per key, several
  totals in separate passes and neighbouring rows read by position, with a `recommended`
  configuration.
- **Decisions:**
  - The existing skill owns the task: a diagnostic of these rules marks code the skill already
    teaches to rewrite, so the guidance is one more reference, `references/lint.md`, reached from
    the fit section of `SKILL.md`, rather than a skill of its own.
  - The description gained one trigger, "a typesafeql/prefer-\* lint diagnostic".
  - The rules follow the fit criteria of the skill. What the criteria leave to plain JavaScript
    is not reported: rows collected into arrays, an index being built, a lookup in a `Map` the
    function was given. A `filter` that searches another collection is reported only with the
    `semiJoins` option.
  - Full-join diffs and ranking or top-N per group have no rule; the reference says so.
- **Checks:**
  - 55 rule tests through oxlint's `RuleTester`; the built plugin run by the real oxlint in
    `test/package.test.ts`; the packed tarball installed in a scratch project and enabled through
    `.oxlintrc.json`, `extends` in `oxlint.config.ts`, a Vite+ `lint` block, and ESLint 9.
  - The rules were run over a real TypeScript codebase of 343 files; the false positives found
    there (a cache per key, a nested index, an entry fetched to be filled, a list the loop grows,
    a predicate that only excludes a value, a comparison that sorts pairs into buckets) became
    `valid` test cases and were fixed.
  - Discovery with the changed description, on the 20 prompts above plus one that quotes a
    `typesafeql(prefer-group-by)` diagnostic and asks to fix it, one run each: Opus 5.5 and Sonnet
    5.5 loaded the skill for all 11 matching prompts and skipped all 10 others; Haiku 5.5 loaded
    it for 8 of the 11 and skipped all 10 others. All three loaded the skill for the diagnostic
    prompt, read `references/lint.md` or `references/aggregates.md`, and rewrote the loop with the
    library.
- **Remaining work:** the `repository` field, as before.

### Batch 4, 2026-12-08: first release

- **Decisions:** the library is hosted at `github.com/lebedev-nikita/typesafeql`, named in the
  `repository` field of `package.json`, which is what Intent's consumer discovery needs.
  Distribution stays package-only.
- **Remaining work:** none recorded.

### Batch 5, 2026-12-08: release 0.1.1

- **Scope assessed:** no source change since 0.1.0. The release is the first one published by
  `.github/workflows/release.yml` through npm trusted publishing, with provenance.
- **Decisions:** `metadata.library_version` and the records stamped 0.1.1; guidance unchanged.

### Batch 6, 2026-12-08: feedback from a consumer codebase

- **Scope assessed:** feedback from adopting 0.1.0 in a 70,000-line TypeScript codebase (Bun,
  Vite+, oxfmt at width 80) with all four rules at `error`: 84 reports, 47 rewritten, 37 silenced.
  The library changes below, on the working tree after release 0.1.1.
- **Library changes that touch guidance:**
  - `Query.joinOne`: exactly one match per row, a `RangeError` on none or several. The rewrite of
    `index.get(key)!` and `find(…)!`, which agents had turned into a silently dropping `join`.
  - `Query.distinct` by columns or by a key function keeps the first whole row of each key
    (`DISTINCT ON`); `first` and `last` take sort keys (argmin and argmax inside `agg`). Together
    they replace the reversed sort before `toMap` the consumer needed to pick a group's winner.
  - `Query.notNull(columns)` drops rows with `null` or `undefined` columns and narrows them, which
    a `where` on a column cannot without a type guard written by hand.
  - `concat(value, separator)` joins strings per group, instead of `derive(array(…), join)`.
  - The rules: `prefer-join` skips passes over a small fixed list (an array literal, a constant
    written out in the code or imported under an upper-case name), scans that carry a state they
    branch on, caches filled outside any pass, totals kept per key, a collection the row selects
    and membership tests on the row's own collection; it reports an asserted match with a message
    for `joinOne`, and an index that collects rows per key as `joinMany`. Every rule skips code in
    `page.evaluate` and the like. `prefer-agg` groups only collections named the same way every
    time, not ones computed anew by a call or an `await`.
- **Decisions:**
  - No join by column names to shorten five-line joins at width 80: the maintainer judged the
    length acceptable and a matter of the consumer's formatter settings; the README and
    `lint.md` say once that a rewrite is often longer.
  - `joinOne` throws on several matches too, although the `find(…)!` it replaces took the first.
  - The rules stay at `warn` in `recommended`; the README and `lint.md` now advise against `error`
    and show `overrides` for tests and rendering hot paths, which the rules cannot tell by shape.
  - An imported constant counts as a fixed list by its upper-case name, its initializer being in
    another file; a local one only by its literal initializer.
- **Checks:**
  - Unit and type-level tests for every new operator; 16 new rule tests, among them the silenced
    places of the consumer reduced to their shape.
  - The built plugin run over the consumer's code as it was before the rewrite: 84 reports before
    (the count the consumer saw), 68 after. The 16 that disappeared are all among the 37 the
    consumer silenced; none of the 47 it rewrote disappeared and none appeared. Of the 21 silenced
    places still reported, 4 now advise `joinOne` and 7 sit in tests or rendering code that
    `overrides` covers.
  - Every runnable example added to the skill was executed against the source and matched its
    result comment.
- **Remaining work:** `metadata.library_version` and the records stay at 0.1.1 until the release
  that ships these changes; stamp them then. Discovery was not re-run: the description did not
  change.

### Batch 7, 2026-12-08: operations the consumer missed

- **Scope assessed:** a list from the same consumer of patterns written by hand with `flatMap`
  and `for…of`: unnest, one row per group, neighbours, segments, fill-forward, a null filter,
  unordered pairs and zip. Each checked against the existing API before adding anything.
- **Library changes that touch guidance:**
  - `Query.zip` pairs rows with a source by position and throws on different lengths;
    `Query.zipSafe` keeps every row with `null` past the source's end.
  - `Query.joinOneSafe`: `null` where `joinOne` throws, for no match or several.
  - `lastValue(value)`, `LAST_VALUE … IGNORE NULLS`, carries a value forward in a window.
  - `window(columns)` without `over`: one partition in input order.
  - `prefer-window` reports a neighbour only when it is compared with the current row on one
    column and another of its columns is read: the previous or next row of the same group.
- **Decisions:**
  - Maintainer rule: where an operator must choose between throwing and `null`, the plain method
    throws and a twin with the suffix `Safe` gives `null`. Applied to `joinOne` and `zip`; `zip`
    lost the `"shortest"` mode it had briefly, now `zipSafe(…).notNull(alias)`.
  - No new operator for unnest (`crossJoin` per level), one row per group (batch 6), a null filter
    (`notNull`, batch 6), unordered pairs (self `crossJoin` on `rowNumber`) or segments (running
    `count` then `groupBy`): each is a few calls, shown in `joins.md` and `windows.md`.
  - No `pairwise`, and no `prev` or `next` in `select`: no SQL counterpart, and `lead` covers it.
    A neighbour read in one `map` over one array is plain JavaScript, so `prefer-window` no longer
    reports it; that changes the fit criteria, in the README, the skill and the rule together.
  - No new lint rules: nested `flatMap`, pairs and `b[i]` in a lone `map` read well as they are,
    and the stateful scans of fill-forward and segments are what `prefer-join` now skips.
- **Checks:** unit and type tests for each operator; the README samples; the new examples of
  `joins.md` and `windows.md` run against the source and matched their comments; the built plugin
  over the consumer's code: `prefer-window` 5 reports to 0, all five a lone `xs[i + 1]` in a `map`;
  84 reports in all before batch 6, 63 now.
- **Remaining work:** as batch 6, stamp the version at the release. Open question for the
  maintainer: whether `first()`, which gives `null` on an empty query, should follow the `Safe`
  rule, a breaking change.

### Batch 8, 2026-12-08: only `Unsafe` operators throw

- **Library changes that touch guidance:** the throwing and the `null`-giving variants swapped
  names. `first()`, `joinOne` and `zip` never throw: `first()` gives `null` on an empty query, as
  in 0.1.1, `joinOne` gives `null` for no match or several, `zip` pads with `null` and ignores a
  longer source. `firstUnsafe()`, `joinOneUnsafe` and `zipUnsafe` throw a `RangeError` instead and
  type the value without `null`. The `prefer-join` message for an asserted match names
  `joinOneUnsafe`.
- **Decisions:** the maintainer reversed the rule of batch 7, which superseded the `Safe`
  suffix: the suffix marks the operator that can throw, so an agent tells from the name alone
  which call may fail on the data. The open question of batch 7 is resolved with it: `first()`
  stays as released, so the change breaks nothing of 0.1.1. Errors on invalid arguments, such as
  a negative `limit`, are not data and keep throwing when the query is built.
- **Checks:** unit and type tests for each pair; README samples; `intent maintainer validate`; the
  `zip` example of `joins.md` run against the source.
- **Remaining work:** `record` throws on a row whose key is outside its domain, a failure that
  depends on the data; whether it follows the `Unsafe` rule is for the maintainer to decide.

### Batch 9, 2026-12-08: `record` becomes `recordUnsafe`

- **Library change:** `record` is renamed `recordUnsafe`, with no variant without the suffix: it
  throws a `RangeError` on a row whose key is outside its domain, a failure that depends on the
  data, so the `Unsafe` rule of batch 8 applies. Breaking for code written against 0.1.1.
- **Decisions:** the maintainer chose the `Unsafe` variant only. A variant that does not throw
  would either drop the row silently or change the result's type with a key for the rest; `byKey`
  already covers keys outside a known list. Settles the remaining work of batch 8.
- **Checks:** unit and type tests, README samples, `intent maintainer validate`.
- **Remaining work:** the release that ships batches 6 to 9 changes the API of 0.1.1 (`record`
  renamed), so it is a minor version, 0.2.0; stamp the version then.

### Batch 10, 2026-12-08: release 0.2.0

- **Scope assessed:** batches 6 to 9 shipped as a minor version, since renaming `record` to
  `recordUnsafe` breaks code written against 0.1.1.
- **Decisions:** `metadata.library_version` and the records stamped 0.2.0; guidance unchanged
  since batch 9.

### Batch 11, 2026-12-08: fewer reports not worth a rewrite, release 0.2.1

- **Scope assessed:** the 34 places the consumer still silenced on 0.2.0, with the reasons in their
  comments. Run without the comments, 0.2.0 no longer reported 13 of them (fixed lists, browser
  pages, a cache, fresh snapshots); `oxlint --report-unused-disable-directives` finds such stale
  comments, which `lint.md` now says.
- **Library changes that touch guidance:** `prefer-join` reports a search or nested loops only when
  the condition requires a key equality between the two rows among its `&&`; a `filter` keyed on
  the whole row of a pass over a list of keys (a parameter not destructured) is a split, not a
  join; a search or a lookup whose miss throws the author's own error right after is left alone,
  while `find(…)!` still points to `joinOneUnsafe`. `prefer-group-by` skips keys from a pass over a
  fixed list of columns. The fixed-list check moved to `ast.ts`, shared by both rules.
- **Decisions:**
  - Fit criteria narrowed, in the README, the skill and the rules together: one search on a range,
    an offset or membership, or a split over a list of keys, is plain JavaScript. Predicate joins
    stay in the API and the references.
  - No operator for "first match or my own error": the first match per key is
    `joinOne({ x: from(source).distinct(key) }, …)`, a recipe in `joins.md` and the README, and a
    custom error stays plain code the rule no longer reports.
  - No threshold option for small lists: their size is not known from the code.
  - A patch release, 0.2.1: the API does not change.
- **Checks:** 6 new rule tests and 3 changed, three former `invalid` cases now `valid` by the
  criteria change, and guards that a key equality next to ranges, and a destructured list of
  records, still report. The built plugin over the consumer's code: on the code before its
  rewrite, 63 reports to 47 and none new; the 16 gone are 12 places it silenced and 4 it rewrote
  (a membership join, two splits over lists of ids, a top-per-group the rule reported as
  `joinMany`). On its current code, with the comments removed, 21 to 9: two in rendering code and
  one in a test, for `overrides`; three asserted or first-match searches; a layout algorithm for
  `prefer-agg`; two vector or pre-seeded totals for `prefer-group-by`.
- **Remaining work:** none recorded.

### Batch 12, 2026-12-08: the rewrites the rules missed, release 0.2.2

- **Scope assessed:** the places where rewriting gave the consumer most, which 0.2.1 did not report
  or reported with the wrong advice, found by running it over the consumer's code before the
  rewrite.
- **Library changes that touch guidance:**
  - `prefer-group-by` reports rows collected, or a state fetched or created, per key glued into a
    string (`${a}\0${b}` or `[a, b].join(…)`), message `compositeKey`; a glued key written without
    reading the entry, an index being built, is left to the reads.
  - `prefer-join` reports a row of another array read at the position of the row of a pass,
    `others[index].name`, for `zip`, or `zipUnsafe` under `!`; a value read so, an offset position,
    a fixed list and the row's own collection are left alone. A read used as an array (`?? []`,
    `.map`, `.length`) advises `joinMany`. Several indexes read in one pass give one report naming
    them all (`indexes`).
  - `prefer-window` reports, inside a pass over groups, a `filter` on the greatest or least value
    of the same collection (`best`, for `rank`) and the first row of a sort of the row's own
    collection (`sorted`, for `first(desc(…))` or `distinct`). Over one collection outside a pass
    both stay plain JavaScript.
  - The glued-key check moved to `ast.ts`, shared by `prefer-join` and `prefer-group-by`.
- **Decisions:**
  - A `let` carrying a value from row to row is not reported: it is most often plain loop state;
    `lint.md` points to `lastValue` for the case it carries the last present value.
  - The README and `lint.md` show `overrides` that turn the rules off for tests and rendering
    paths, and warn against leaving test files out of a lint that also type-checks.
  - A patch release, 0.2.2.
- **Checks:** 10 new rule tests, `valid` and `invalid` for each item, and the existing ones as
  guards. The built plugin over the consumer, its test files left out as its own `overrides` do:
  on its committed code 45 reports with 0.2.1, 49 now, 8 new (the glued keys of
  `psychosophy-answers.ts` and `store.ts`, `first[index]`, a top-per-group `filter`, a sort to pick
  a group's first row, `questionBodies[index]` in a render path) and 4 merged into the one report
  of their pass; on its working tree 0 before and 3 now.
- **Remaining work:** none recorded.

### Batch 13, 2026-12-09: shorter queries from consumer feedback, release 0.3.0

- **Scope assessed:** the places where the consumer's queries came out longer than the code they
  replaced (`selectedPairs`, `sharedQuestionNumbers`, `cutHeadings`, `bookmarks.ts`): key
  selectors the formatter spreads over five lines, matches unpacked by hand after `joinMany` and
  `joinOne`, a rank window and an alias to keep the best rows of a group, `orderBy` over four lines.
- **Library changes that touch guidance:**
  - Every join by key takes column names: `"id"` on both sides, or pairs `{ left: right }`,
    several for a composite key, checked as key selectors are; `fullJoin` too.
  - `joinMany`, `joinOne` and `joinOneUnsafe` take `{ select }` last, typing the column `V[]`,
    `V | null` or `V`.
  - `whereMax(value, { per })` and `whereMin`: the rows of each group whose value is the greatest
    or least, ties included, rows unchanged and in input order, `null` and `undefined` skipped.
  - `asc` beside `desc`, both taking a selector or a column name; a column name needs one of them,
    a bare name is a type error and a `TypeError`. A bare selector still sorts ascending.
  - `toIndex(key, value?)`: an index whose keys compare structurally, `get` giving `null` for a
    missing key. `prefer-join` stays silent on its reads, and on `toMap` reads as before.
  - Lint messages: `prefer-window` `best` points to `whereMax`; `prefer-join` `compositeKey` names
    columns and `toIndex`.
- **Decisions:**
  - The consumer's developer asked for the direction written out for column names, so a bare
    column name does not compile. Bare selectors stay ascending for compatibility; the docs write
    `asc`. Making `asc` mandatory for selectors too is a later, breaking step: a deprecated
    overload first, then its removal in a minor release.
  - No `n` or `withTies` on `whereMax`, no `QUALIFY`: top-N with N above 1 stays a rank window.
  - `Index.get` gives `null`, not `undefined`, following the rule that absence is `null`.
  - `select` only on the joins that give one row per left row; `join` and `leftJoin` keep the row.
  - A minor release, 0.3.0.
- **Checks:** 326 tests, among them new ones for each form, with type-level tests for the rejected
  columns. In a copy of the consumer with the build linked, the four places rewritten type-check,
  their tests pass (58), its lint is clean on them, and the rewritten `documentBookmarks` equals the
  committed one on 2,000 random documents. Lines, before the library, with 0.2.2, with 0.3.0:
  `selectedPairs` 8, 12, 4; `sharedQuestionNumbers` 16, 20, 17; `cutHeadings`' index 4, 7, 7;
  `documentBookmarks`' text bookmarks 20, 26, 16.
- **Remaining work:** none recorded.

### Batch 14, 2026-12-09: every sort key states its direction, release 0.4.0

- **Scope assessed:** the sort keys of `orderBy`, `over.orderBy`, `first` and `last`, after the
  maintainer asked for `asc` to be required for selectors as well as for column names.
- **Library changes that touch guidance:**
  - `OrderKey` is an `Order` only: a bare selector no longer compiles and throws a `TypeError`
    when the query, window or aggregate is built. `window` checks its `orderBy` when built rather
    than when run.
- **Decisions:**
  - A breaking change in a minor release, 0.4.0, as 0.x allows, with no deprecation release
    before it: the maintainer chose to require the direction now.
  - The rule in SKILL.md names all four places a sort key goes; README, references and the
    domain map write `asc` everywhere.
- **Checks:** 327 tests, the existing ones rewritten with `asc` and one new test of the rejection
  in each place; `vp check`, README samples, fallow, `intent maintainer validate`.
- **Remaining work:** none recorded.

### Batch 15, 2026-12-19: column names and null-safe dotted paths across selectors, release 0.5.0

- **Scope assessed:** extending string selectors (`src/path.ts`) from top-level column names to
  column names and dot-separated paths (up to 4 levels deep, plain objects only) across queries,
  aggregates, sorting, windows and joins.
- **Library changes that touch guidance:**
  - `Path<T>`, `PathValue<T, P>`, `PathTo<T, Bound>`, `PathMap<T>`, `Projected<T, M>` added in
    `src/path.ts` and exported as types from `src/index.ts`. Literal keys of `Row` win over path
    splitting; traversing through a `null` or `undefined` intermediate yields `null` (typed
    `T | null`), following the library's absence rule.
  - `Query.select` accepts a single path (`select("customer.country")`) or a path map
    (`select({ country: "customer.country", month: "month" })`). `Query.groupBy` accepts a path map
    (`groupBy({ country: "customer.country", month: "month" })`).
  - `distinct`, `whereMax`, `whereMin` (and `per`), `toMap`, `toIndex`, `toRecord`, `asc`, `desc`,
    `Over.partitionBy` (`path | path[] | fn`), `lag`, `lead`, value/key aggregates (`sum`, `avg`,
    `min`, `max`, `lastValue`, `array`, `concat`, `byKey`, `recordUnsafe`), join `KeyColumns` and
    `JoinOptions.select` all accept column names and dotted paths.
  - Predicates (`where`, `count`, `every`, `some`, `filter`) stay functions only (no truthy path
    shorthand); `notNull` stays top-level columns only; `crossJoin` keeps strings as iterables.
- **Decisions:**
  - Chosen over embedding a full string expression DSL (such as `typelambda`): covers the common
    field/nested-field selectors without runtime dependencies, ES2023 built-ins or a second
    expression language, while `typelambda`'s `l(...)` already composes externally.
  - Nullable intermediate traversal returns `null` (not `undefined`) to match `typesafeql`'s
    absence semantics.
  - `groupBy` uses an explicit path map `{ alias: "a.b" }` for nested keys rather than bare dotted
    strings so output column names never collide or include dots.
  - `Query` preserves strict covariance by typing path-bearing overloads with `this: Query<T>` and
    keeping raw non-conditional parameter types on implementation signatures.
  - Minor release `0.5.0`; `metadata.library_version` and planning records stamped `0.5.0`.
- **Checks:** 343 unit and type-level tests (19 files, including `test/readme.test.ts` and
  `test/package.test.ts` verifying zero `any` in `dist/index.d.ts`), `vp check`, `fallow`,
  `intent maintainer validate` (type-checking every skill code fence), and `just ci`. Fresh
  consumer agent execution was not re-run in this batch (description unchanged).
- **Remaining work:** none recorded.

### Batch 16, 2026-12-19: `typesafeql/prefer-path` lint rule, release 0.5.1

- **Scope assessed:** `src/oxlint/prefer-path.ts`, `src/oxlint/index.ts`, `test/oxlint/prefer-path.test.ts`,
  `test/package.test.ts`, `README.md`, `skills/typesafeql/references/lint.md`.
- **Library changes that touch guidance:**
  - New `typesafeql/prefer-path` oxlint rule (included in `recommended` at `"warn"`) that inspects
    files importing `typesafeql` and reports trivial field-reading selectors across `select`,
    `groupBy`, `distinct`, `whereMax`/`whereMin` (and `per`), `window` (`partitionBy`, `lag`,
    `lead`), `asc`/`desc`, value/key aggregates (`sum`, `avg`, `min`, `max`, `lastValue`, `array`,
    `concat`, `byKey`, `recordUnsafe`), `toMap`/`toIndex`/`toRecord`, and join key selectors /
    `{ select }`.
  - Stays silent on files without `typesafeql` imports, predicates (`where`, `count`, `every`,
    `some`, `filter`), identity selectors, computed/spread expressions, explicit parameter type
    annotations (standalone typed definitions), casts/non-null assertions, optional chaining without
    `?? null`, nested `.length`/`.size`, paths deeper than 5 segments, `crossJoin`, `derive`, and
    composite `toIndex` tuple keys.
- **Decisions:**
  - Patch release `0.5.1`; `metadata.library_version` and planning records stamped `0.5.1`.
  - Report-only (no autofix) because oxlint JS plugins lack type information; the diagnostic gives
    the exact replacement string for the author or agent to apply and type-check.
- **Checks:** 15 new rule tests in `test/oxlint/prefer-path.test.ts`; built plugin run over
  `test/examples.test.ts`, `test/examples.types.ts` (64/64 valid reports, 0 false positives),
  `src/` (0 reports), and `README.md` (caught 7 remaining arrow selectors which were updated);
  `test/package.test.ts` updated for `prefer-path`; full `just ci`.
- **Remaining work:** none recorded.

### Batch 17, 2026-12-19: aggregate combinator inference, standalone `recordUnsafe`, `filterNotNull` and same-path join keys, release 0.6.0

- **Scope assessed:** `src/aggregate.ts`, `src/path.ts`, `src/index.ts`, `src/oxlint/prefer-path.ts`,
  `test/aggregate.test.ts`, `test/examples.types.ts`, `test/package.test.ts`,
  `test/oxlint/prefer-path.test.ts`, `README.md`, `skills/typesafeql/SKILL.md`,
  `skills/typesafeql/references/aggregates.md`, `skills/typesafeql/references/lint.md`.
- **Library changes that touch guidance:**
  - `filter`, `byKey` and `recordUnsafe` now wrap `spec` in `Spec<NoInfer<Row>, Out>` first, with a
    fallback overload without `NoInfer` for standalone calls, so passing a reusable aggregate
    (`counts`, `sum("total")`) inside `agg` keeps the surrounding query's full row type. `byKey`
    keeps its path overload last so TS 7.0.2 reports clean diagnostics on path and spec mismatches.
  - `recordUnsafe` gained a standalone path overload returning
    `Aggregate<RequiredPathRow<P, D>, Record<D, Out>>` restricted to `Spec<unknown, Out>`, where
    every segment of the path is required and non-nullable (`RequiredPathRow` in `src/path.ts`).
    `count` gained a zero-argument overload returning `Aggregate<unknown, number>` while keeping
    `count<Row = unknown>(predicate?)`, so wrong key paths report cleanly against `count()`.
  - New `filterNotNull(columns, spec)` exported from `src/index.ts`: folds only rows where one or
    more top-level columns are neither `null` nor `undefined`, narrowing those columns via
    distributive `NoInfer<NotNull<Row, K>>` so unions remain intact.
  - `typesafeql/prefer-path` reports redundant single-field join key objects `{ id: "id" }` /
    `{ "meta.id": "meta.id" }` with message `sameJoinKey`, suggesting `"id"` / `"meta.id"`.
- **Decisions:**
  - `derive` was left untouched: it has no other parameter depending on `Row`, and tests confirmed
    it already infers correctly without `NoInfer` or extra overloads.
  - The standalone `recordUnsafe` path overload uses `Spec<unknown, Out>` rather than
    `Aggregate<Row & RequiredPathRow<P, D>, ...>` to close a weak-type soundness hole: intersecting
    `RequiredPathRow` with `PathRow` (e.g. `sum("missing")`) defeated TS's weak-type check.
  - A type-guard overload on `filter` was rejected: on both TS 6.0.3 and TS 7.0.2 it broke normal
    non-guard `filter` calls (`r` inferred as `unknown`) and failed for unannotated inline type
    guards; `filterNotNull` solves the nullable-column case cleanly without row annotations.
  - Reporting `.agg({ x: aggFn }).x` in `prefer-path` was skipped: it is outside the rule's
    path-shorthand scope and risks false positives on `Grouped.agg({ first: first() }).first()`.
  - Minor release `0.6.0` (new public export `filterNotNull`).
- **Checks:** `vp check` (TS 7.0.2), 366 tests across 20 files (including `test/readme.test.ts` and
  `test/package.test.ts` verifying exact exports and zero `any` in `dist/index.d.ts`), `fallow`,
  `just build`, `just skills` (`intent maintainer check` and `intent maintainer stale --check`),
  and `just package` (`publint` and `attw`). Built `dist/oxlint.js` run over `src/`, `test/`,
  the consumer's `tooling/` (379 files, 0 false positives) and a smoke file verifying
  `sameJoinKey` fires properly. Fresh consumer agent execution was not re-run (skill description
  unchanged).
- **Remaining work:** none recorded.
