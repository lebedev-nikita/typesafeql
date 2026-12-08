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
| typesafeql | core | relational-transforms | fit decision, query rules, compile errors; joins, aggregates, diffs, windows | 12            |

## Failure Mode Inventory

### typesafeql (12 failure modes)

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
