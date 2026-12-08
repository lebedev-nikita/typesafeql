# TypesafeQL

## Test-driven development

Develop test-first: invoke the `tdd` skill for every change to the library's behaviour or types and
work red → green → refactor, one behaviour at a time.

A change to typing starts red too: write the type-level test first — the exact inferred type the
call must have, or `@ts-expect-error` on the call that must be rejected — and watch the type check
fail before touching the types.

## Tests

`vp test` never type-checks: `expectTypeOf`, `@ts-expect-error` and the declared-data files
`test/*.types.ts` go red or green only under `just check`.

`test/readme.test.ts` type-checks and runs every ` ```ts ` block of `README.md`, and compares
each `console.log(value)` with the JavaScript value written in the comment after or under the call
(`new Map([…])` for a map). A ` ```ts setup ` block is prepended to every later block. A
change to behaviour or types updates the README samples it affects in the same change.

## Type-level invariants

- `Query` stays covariant in `Row`; `test/query.test.ts` guards it, and the `this: Query<object>`
  overloads depend on it. A function-typed field that takes `Row` breaks it, with the errors far
  from the cause: TS2394 on the join overloads and "`Query<object>` is not assignable to
  `Query<unknown>`". Methods are exempt, their parameters being bivariant, so a private helper that
  takes rows is a method (`#joined`), and `Grouped.#groups` takes the spec instead of a row.
- The alias check `NewAlias<S, Row>` stays intersected into the `sources` parameter, typed by the
  signature's own `S`. In a return type, a field, or a parameter of a signature not generic in `S`,
  it makes `Query` invariant.
- A parameter that checks column names of `Row` against the other side, `KeyColumns<Row, …>`,
  takes the other side's type from the signature's own source parameter, `ElementOf<S[keyof S]>`
  or `ElementOf<I>` with `source: I`. Given a plain element type parameter, `KeyColumns<Row, U>`,
  it makes `Query` invariant, with the same far-off errors.
- `Aggregate` and `WindowFunction` carry a type-only brand (`src/brand.ts`). TypeScript counts ES
  private fields as keys when inferring a mapped type, so without it a bare `count()` passed where
  columns belong infers the columns `{ "#fold": … }` and compiles; `SomeColumns` rejects it by the
  brand.

## Runtime contracts

- No export is named `then`: the module namespace would become a thenable, and
  `await import("typesafeql")` would resolve to whatever `then` gives. `test/package.test.ts` lists
  the exports.
- An aggregate's `step` may mutate its state and return it; its `done` may run many times, also
  between steps, and returns a value later steps cannot change. Windows rely on both: a frame open
  at the start calls `done` after every row, and a whole-partition value is computed once and
  shared by the partition's rows.
- `engines.node` (`>=16.11`, for class static blocks) and the README's runtime line follow the
  built-ins the code uses: the ES2022 build target transpiles syntax only, so a newer built-in such
  as `Array.prototype.toSorted` raises both.

## Lint plugin

`src/oxlint` is the second entry of the package, `typesafeql/oxlint`. It imports oxlint's types
only, and its declarations name none of them, so the package stays free of dependencies.

- The rules have no type information and decide by the shape of the code. Each one was tuned on a
  real codebase: before widening what a rule reports, run it over real code with the built plugin
  and read every finding.
- A rule stays silent on what the fit criteria leave to plain JavaScript: rows collected into
  arrays, an index being built, a membership `filter`, a state or cache per key. The `valid` cases
  of `test/oxlint` name these; a change that makes one of them report is a change of the criteria,
  made in the README, the skill and the rule together.
- `resolve` gives a name the file does not declare a variable of its own, so that the short test
  sources, which declare nothing, are analysed like real code.

## Publishing

npm refuses to run in this checkout (`EBADDEVENGINES`: the devEngines name Bun), and `bun publish`
supports neither OIDC nor provenance. Pack with `just package <path>` and run npm on the tarball
from outside the checkout, as `.github/workflows/release.yml` does.

<!-- intent-maintainer:start -->

## Library Skill Maintenance

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before substantial library source, documentation, examples, tests, or skill work, run `bunx --no-install --package @tanstack/intent intent maintainer meta generate-skill` and follow the packaged maintainer procedure.
Use the current request and repository evidence. For initial skills, propose a useful batch and reuse any scope already agreed with the maintainer.
Before handing off a skill batch or library change, run `bunx --no-install --package @tanstack/intent intent maintainer review --json`. Follow the maintainer procedure to update affected guidance, run task checks, and record completed review outcomes. Report an evidence-backed no-op or missing evidence explicitly.
Create and incrementally maintain domain_map.yaml, skill_spec.md, and skill_tree.yaml in the established artifact location for every skill batch. Preserve prior tasks, maintainer decisions, and remaining work.
Keep maintainer decisions and changes in the repository; do not require the user to repeat the procedure in later sessions.
Use intent maintainer setup to initialize missing records, maintainer add to register skills, maintainer status to identify work, and maintainer sync to update generated metadata. Finish with intent maintainer check.
<!-- intent-maintainer:end -->
