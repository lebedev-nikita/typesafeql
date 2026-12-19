// The real-world transformations of the design spike, kept as type-level tests: every expectType
// and every expected error below must keep holding. Only type-checked (by `vp check`), never run:
// the data is declared, not defined.
import {
  array,
  asc,
  avg,
  byKey,
  count,
  denseRank,
  derive,
  desc,
  entries,
  every,
  filter,
  filterNotNull,
  first,
  from,
  fullJoin,
  lag,
  lead,
  max,
  rank,
  recordUnsafe,
  rowNumber,
  sum,
  type Orderable,
  type Query,
} from "../src/index.ts";

/** True when A and B are identical, which also tells a flat object type from an intersection. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const expectType =
  <A>() =>
  <B>(value: B & (Equal<A, B> extends true ? B : never)): B =>
    value;

// ---------- tooling/runs/store.ts:444, storedRuns ----------

type Run = { id: string; typology: "socionics" | "psychosophy"; sealedAt: string };
type CaseRow = { runId: string; caseId: string; label: string; evaluated: boolean };
type ClubRow = { runId: string; caseId: string; club: string };
type ConfidenceRow = { runId: string; caseId: string; function: string; confidence: number };

declare const runRows: readonly Run[];
declare const caseRows: readonly CaseRow[];
declare const clubRows: readonly ClubRow[];
declare const confidenceRows: readonly ConfidenceRow[];

const cases = from(caseRows)
  .joinMany(
    { clubs: clubRows },
    (c) => [c.runId, c.caseId],
    (r) => [r.runId, r.caseId],
  )
  .joinMany(
    { confidence: confidenceRows },
    (c) => [c.runId, c.caseId],
    (r) => [r.runId, r.caseId],
  )
  .select((c) => ({
    ...c,
    clubs: c.clubs.map((item) => item.club),
    confidence: from(c.confidence).toRecord(
      (r) => r.function,
      (r) => r.confidence,
    ),
  }));

const storedRuns = from(runRows)
  .joinMany(
    { cases },
    (run) => run.id,
    (c) => c.runId,
  )
  .select((run) => ({ ...run, evaluated: run.cases.some((c) => c.evaluated) }))
  .toArray();

expectType<
  {
    evaluated: boolean;
    id: string;
    typology: "socionics" | "psychosophy";
    sealedAt: string;
    cases: {
      clubs: string[];
      confidence: Record<string, number>;
      runId: string;
      caseId: string;
      label: string;
      evaluated: boolean;
    }[];
  }[]
>()(storedRuns);

// A key of another type on the right side is an error.
from(caseRows).join(
  { run: runRows },
  (c) => c.runId,
  // @ts-expect-error number is not string
  (run) => run.id.length,
);
from(caseRows).join(
  { club: clubRows },
  (c) => [c.runId, c.caseId],
  // @ts-expect-error a key of one part against a key of two
  (r) => [r.runId],
);

// ---------- tooling/runs/psychosophy-answers.ts:340, verdicts and scoreReadings ----------

const PARAMETERS = ["height", "orientation", "stance"] as const;
type Parameter = (typeof PARAMETERS)[number];
const VERDICTS = ["correct", "wrong", "missed"] as const;
type Verdict = (typeof VERDICTS)[number];
type Counts = Record<Verdict, number>;
type Theme = "В" | "Л" | "Э" | "Ф";
type Answer = { id: string; dossier: string; function: Theme; position: number; reference: string };
type Reading = Record<Parameter, string | null> & { reason?: string };

declare const answers: readonly Answer[];
declare const readings: ReadonlyMap<string, Reading>;
declare const known: (answer: Answer, parameter: Parameter) => string;
const place = (answer: Answer) => `${answer.position}${answer.function}`;

const verdicts = from({ answer: answers })
  .join(
    { reading: entries(readings) },
    ({ answer }) => answer.id,
    (r) => r.key,
  )
  .crossJoin({ parameter: PARAMETERS })
  .select(({ answer, reading, parameter }) => {
    const read = reading.value[parameter];
    const verdict: Verdict =
      read === null ? "missed" : read === known(answer, parameter) ? "correct" : "wrong";
    return { answer, reading: reading.value, parameter, read, verdict };
  });

type VerdictRow = {
  answer: Answer;
  reading: Reading;
  parameter: Parameter;
  read: string | null;
  verdict: Verdict;
};
expectType<VerdictRow[]>()(verdicts.toArray());

const tally = recordUnsafe(VERDICTS, "verdict", count());
const scores = verdicts.agg({
  total: tally,
  byParameter: recordUnsafe(PARAMETERS, "parameter", tally),
  byFunction: byKey("answer.function", tally),
  byValue: byKey((row) => known(row.answer, row.parameter), tally),
  byPlace: byKey((row) => place(row.answer), recordUnsafe(PARAMETERS, "parameter", tally)),
  byReason: filterNotNull("read", byKey("read", tally)),
  mistakes: filter(
    (row) => row.verdict === "wrong",
    array((row) => ({ id: row.answer.id, read: row.read })),
  ),
});

expectType<{
  total: Counts;
  byParameter: Record<Parameter, Counts>;
  byFunction: Map<Theme, Counts>;
  byValue: Map<string, Counts>;
  byPlace: Map<string, Record<Parameter, Counts>>;
  byReason: Map<string, Counts>;
  mistakes: { id: string; read: string | null }[];
}>()(scores);

const read = from(answers).semiJoin(
  entries(readings),
  (a) => a.id,
  (r) => r.key,
);
expectType<Answer[]>()(read.toArray());

// ---------- tooling/runs/psychosophy-metrics.ts:83 and :221 ----------

type Scored = {
  exact: boolean;
  firstTwo: boolean;
  correctPositions: number;
  knownPositions: number;
};
declare const scored: readonly Scored[];

const summary = from(scored).agg({
  total: count(),
  exact: count((s) => s.exact),
  firstTwo: filter((s) => s.firstTwo, { n: count(), positions: sum((s) => s.correctPositions) }),
  positions: sum((s) => s.correctPositions),
  positionsTotal: sum((s) => s.knownPositions),
  meanPositions: avg((s) => s.correctPositions),
});
expectType<{
  total: number;
  exact: number;
  firstTwo: { n: number; positions: number };
  positions: number;
  positionsTotal: number;
  meanPositions: number | null;
}>()(summary);

declare const references: readonly { expected: string | null }[];
const mostFrequent = from(references)
  .where((r): r is { expected: string } => r.expected !== null && !r.expected.includes("?"))
  .groupBy("expected")
  .agg({ n: count() })
  .orderBy(
    desc((r) => r.n),
    asc((r) => r.expected),
  )
  .first();
expectType<{ expected: string; n: number } | null>()(mostFrequent);

// ---------- tooling/runs/psychosophy-answers.ts:742, scoreTypes ----------

const dossiers = from(answers)
  .semiJoin(
    entries(readings),
    (a) => a.id,
    (r) => r.key,
  )
  .groupBy((a) => ({ dossier: a.dossier }))
  .agg({
    reference: derive(first(), (a) => a!.reference),
    answers: array(),
    highest: max((a) => a.position),
    allFirst: every((a) => a.position === 1),
  })
  .toArray();
expectType<
  {
    dossier: string;
    reference: string;
    answers: Answer[];
    highest: number | null;
    allFirst: boolean;
  }[]
>()(dossiers);

// A column that does not exist is an error.
// @ts-expect-error no such column
from(answers).groupBy("dossir");
// @ts-expect-error no such column
from(scored).agg({ n: sum((s) => s.exactt) });

// ---------- user-defined operators through .pipe ----------

const top =
  <T>(n: number, key: (row: T) => Orderable) =>
  (query: Query<T>) =>
    query.orderBy(desc(key)).limit(n);

// The row type reaches the lambda through the return type of `top`.
const topDossiers = from(answers)
  .groupBy("dossier")
  .agg({ n: count() })
  .pipe(top(3, (r) => r.n))
  .toArray();
expectType<{ dossier: string; n: number }[]>()(topDossiers);

from(answers)
  .groupBy("dossier")
  .agg({ n: count() })
  // @ts-expect-error no such column
  .pipe(top(3, (r) => r.m));

const unread = from(answers).antiJoin(
  entries(readings),
  (a) => a.id,
  (r) => r.key,
);
expectType<Answer[]>()(unread.toArray());

// ---------- join on a condition: a fragment inside a question, ~20 places in vibonics ----------

type Span = { id: string; start: number; end: number };
declare const fragments: readonly Span[];
declare const questions: readonly Span[];

// tooling/function-statistics.ts:76
const inQuestions = from(fragments).semiJoin(
  questions,
  (fragment, question) => fragment.start >= question.start && fragment.end <= question.end,
);
expectType<Span[]>()(inQuestions.toArray());

// tooling/annotator/src/domain/annotation-context.ts:10
const located = from({ fragment: fragments })
  .leftJoin(
    { question: questions },
    ({ fragment }, question) => fragment.start >= question.start && fragment.end <= question.end,
  )
  .toArray();
expectType<{ fragment: Span; question: Span | null }[]>()(located);

const perQuestion = from(questions)
  .joinMany({ fragments }, (q, f) => f.start >= q.start && f.end <= q.end)
  .toArray();
expectType<{ id: string; start: number; end: number; fragments: Span[] }[]>()(perQuestion);

from(fragments).join(
  { question: questions },
  // @ts-expect-error no such column on the right side
  (fragment, question) => fragment.start >= question.begin,
);

// ---------- full join: tooling/runs/evaluate.ts:195, references before and after ----------

type Reference = { caseId: string; expected: string | null };
declare const before: readonly Reference[];
declare const after: readonly Reference[];

const compared = fullJoin(
  { before },
  { after },
  (b) => b.caseId,
  (a) => a.caseId,
);
expectType<
  (
    | { before: Reference; after: Reference }
    | { before: null; after: Reference }
    | { before: Reference; after: null }
  )[]
>()(compared.toArray());

// A null on one side proves the other side present: no `!` and no `?.` after the check.
const changed = compared
  .where((r) => r.before?.expected !== r.after?.expected)
  .select((r) => ({
    caseId: r.before === null ? r.after.caseId : r.before.caseId,
    kind: r.before === null ? "added" : r.after === null ? "removed" : "changed",
  }))
  .toArray();
expectType<{ caseId: string; kind: string }[]>()(changed);

const overlapping = fullJoin(
  { fragment: fragments },
  { question: questions },
  (fragment, question) => fragment.start < question.end && fragment.end > question.start,
);
expectType<
  (
    | { fragment: Span; question: Span }
    | { fragment: null; question: Span }
    | { fragment: Span; question: null }
  )[]
>()(overlapping.toArray());

fullJoin(
  { before },
  { after },
  (b) => b.caseId,
  // @ts-expect-error keys of different types
  (a) => a.caseId.length,
);
fullJoin(
  { before },
  { after },
  (b) => [b.caseId, b.expected],
  // @ts-expect-error a key of one part against a key of two
  (a) => [a.caseId],
);

// A column of a literal union joins a string column, whichever side it is on.
declare const themeNames: readonly { theme: string; name: string }[];
const named = from(answers).join(
  { theme: themeNames },
  (a) => a.function,
  (t) => t.theme,
);
expectType<{
  id: string;
  dossier: string;
  function: Theme;
  position: number;
  reference: string;
  theme: { theme: string; name: string };
}>()(named.toArray()[0]!);
from(themeNames).semiJoin(
  answers,
  (t) => t.theme,
  (a) => a.function,
);
// Part by part: string against Theme, the constant 1 against number.
from(themeNames).joinMany(
  { answers },
  (t) => [t.theme, 1],
  (a) => [a.function, a.position],
);
from(themeNames).join(
  { answer: answers },
  (t) => [t.theme, 1],
  // @ts-expect-error the second parts differ: a number against a string
  (a) => [a.function, a.dossier],
);

// ---------- window functions ----------

// tooling/typing-score.ts:167: the best pairs of every club, ties included
type Pair = { club: string; quadra: string; score: number };
declare const pairScores: readonly Pair[];

const bestPairs = from(pairScores)
  .window({ partitionBy: (p) => p.club, orderBy: desc((p) => p.score) }, { rank: rank() })
  .where((p) => p.rank === 1)
  .toArray();
expectType<{ club: string; quadra: string; score: number; rank: number }[]>()(bestPairs);

// tooling/database/definitions.ts:24: a heading ends where the next one starts
declare const headings: readonly { title: string; start: number }[];
declare const text: string;
const sections = from(headings)
  .window({ orderBy: asc((h) => h.start) }, { next: lead((h) => h.start) })
  .select(({ next, ...heading }) => ({ ...heading, end: next ?? text.length }))
  .toArray();
expectType<{ title: string; start: number; end: number }[]>()(sections);

// Any aggregate works over a window, nested ones included; later windows see earlier columns.
const trend = from(pairScores)
  .window({}, { total: sum((p) => p.score) })
  .window(
    { partitionBy: (p) => p.club, orderBy: [asc((p) => p.quadra), desc((p) => p.score)] },
    {
      n: rowNumber(),
      dense: denseRank(),
      running: sum((p) => p.score),
      previous: lag((p) => p.score),
      seen: array((p) => p.quadra),
      stats: {
        n: count(),
        share: derive(
          sum((p) => p.score),
          (s) => s / 2,
        ),
      },
    },
  )
  .window(
    { orderBy: asc((p) => p.n), frame: [-2, 0] },
    { moving: avg((p) => p.score), share: derive(first(), (p) => p!.running / p!.total) },
  )
  .toArray();
expectType<
  {
    club: string;
    quadra: string;
    score: number;
    total: number;
    n: number;
    dense: number;
    running: number;
    previous: number | null;
    seen: string[];
    stats: { n: number; share: number };
    moving: number | null;
    share: number;
  }[]
>()(trend);

from(pairScores).window(
  // @ts-expect-error no such column
  { partitionBy: (p) => p.clubb },
  { n: rowNumber() },
);
// @ts-expect-error no such column
from(pairScores).window({}, { previous: lag((p) => p.scor) });
