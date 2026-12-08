// The runtime demo of the design spike, with the results it printed as the expected values.
import { describe, expect, test } from "vite-plus/test";

import {
  array,
  asc,
  avg,
  byKey,
  count,
  denseRank,
  desc,
  filter,
  from,
  fullJoin,
  lag,
  lead,
  rank,
  recordUnsafe,
  rowNumber,
  sum,
  type Query,
} from "../src/index.ts";

const runs = [
  { id: "r1", typology: "socionics" },
  { id: "r2", typology: "psychosophy" },
];
const cases = [
  { runId: "r1", caseId: "a", label: "A" },
  { runId: "r1", caseId: "b", label: "B" },
  { runId: "r2", caseId: "a", label: "A2" },
];
const clubs = [
  { runId: "r1", caseId: "a", club: "ЛИ" },
  { runId: "r1", caseId: "a", club: "ЛС" },
  { runId: "r2", caseId: "a", club: "ЭС" },
];

describe("joins", () => {
  test("nested joinMany on composite keys", () => {
    const nested = from(runs)
      .joinMany(
        {
          cases: from(cases)
            .joinMany(
              { clubs },
              (c) => [c.runId, c.caseId],
              (r) => [r.runId, r.caseId],
            )
            .select((c) => ({
              label: c.label,
              runId: c.runId,
              clubs: c.clubs.map((x) => x.club),
            })),
        },
        (run) => run.id,
        (c) => c.runId,
      )
      .toArray();

    expect(nested).toEqual([
      {
        id: "r1",
        typology: "socionics",
        cases: [
          { label: "A", runId: "r1", clubs: ["ЛИ", "ЛС"] },
          { label: "B", runId: "r1", clubs: [] },
        ],
      },
      { id: "r2", typology: "psychosophy", cases: [{ label: "A2", runId: "r2", clubs: ["ЭС"] }] },
    ]);
  });

  test("antiJoin, leftJoin and toRecord", () => {
    expect(
      from(cases)
        .antiJoin(
          clubs,
          (c) => [c.runId, c.caseId],
          (r) => [r.runId, r.caseId],
        )
        .toArray(),
    ).toEqual([{ runId: "r1", caseId: "b", label: "B" }]);
    expect(
      from(cases)
        .leftJoin(
          { club: clubs },
          (c) => [c.runId, c.caseId],
          (r) => [r.runId, r.caseId],
        )
        .select((c) => [c.label, c.club?.club ?? null])
        .toArray(),
    ).toEqual([
      ["A", "ЛИ"],
      ["A", "ЛС"],
      ["B", null],
      ["A2", "ЭС"],
    ]);
    expect(
      from(clubs).toRecord(
        (c) => c.caseId,
        (c) => c.club,
      ),
    ).toEqual({ a: "ЭС" });
  });

  const questions = [
    { id: "q1", start: 0, end: 10 },
    { id: "q2", start: 10, end: 20 },
  ];
  const fragments = [
    { id: "f1", start: 1, end: 4 },
    { id: "f2", start: 12, end: 15 },
    { id: "f3", start: 8, end: 12 },
  ];
  const inside = (f: { start: number; end: number }, q: { start: number; end: number }) =>
    f.start >= q.start && f.end <= q.end;

  test("joins on a condition", () => {
    expect(
      from(fragments)
        .semiJoin(questions, inside)
        .select((f) => f.id)
        .toArray(),
    ).toEqual(["f1", "f2"]);
    expect(
      from(fragments)
        .antiJoin(questions, inside)
        .select((f) => f.id)
        .toArray(),
    ).toEqual(["f3"]);
    expect(
      from({ f: fragments })
        .leftJoin({ q: questions }, ({ f }, q) => inside(f, q))
        .select(({ f, q }) => [f.id, q?.id ?? null])
        .toArray(),
    ).toEqual([
      ["f1", "q1"],
      ["f2", "q2"],
      ["f3", null],
    ]);
    expect(
      from(questions)
        .joinMany({ fragments }, (q, f) => inside(f, q))
        .select((q) => [q.id, q.fragments.map((f) => f.id)])
        .toArray(),
    ).toEqual([
      ["q1", ["f1"]],
      ["q2", ["f2"]],
    ]);
  });

  test("full joins", () => {
    const before = [
      { caseId: "a", expected: "ИЛЭ" },
      { caseId: "b", expected: "ЛИИ" },
      { caseId: "c", expected: "СЭИ" },
    ];
    const after = [
      { caseId: "b", expected: "ЛСИ" },
      { caseId: "c", expected: "СЭИ" },
      { caseId: "d", expected: "ЭИЭ" },
    ];

    expect(
      fullJoin(
        { before },
        { after },
        (b) => b.caseId,
        (a) => a.caseId,
      )
        .where((r) => r.before?.expected !== r.after?.expected)
        .select((r) => [r.before?.expected ?? null, r.after?.expected ?? null])
        .toArray(),
    ).toEqual([
      ["ИЛЭ", null],
      ["ЛИИ", "ЛСИ"],
      [null, "ЭИЭ"],
    ]);
    expect(
      fullJoin({ f: fragments }, { q: [...questions, { id: "q3", start: 30, end: 40 }] }, (f, q) =>
        inside(f, q),
      )
        .select((r) => [r.f?.id ?? null, r.q?.id ?? null])
        .toArray(),
    ).toEqual([
      ["f1", "q1"],
      ["f2", "q2"],
      ["f3", null],
      [null, "q3"],
    ]);
  });
});

describe("aggregates", () => {
  const rows = [
    { fn: "В", parameter: "height", verdict: "correct" },
    { fn: "В", parameter: "stance", verdict: "wrong" },
    { fn: "Л", parameter: "height", verdict: "correct" },
    { fn: "Л", parameter: "height", verdict: "missed" },
  ] as const;
  type Row = (typeof rows)[number];

  test("nested specs over the whole query", () => {
    const tally = recordUnsafe(["correct", "wrong", "missed"], (r: Row) => r.verdict, count());
    const scores = from(rows).agg({
      total: tally,
      byParameter: recordUnsafe(["height", "orientation", "stance"], (r) => r.parameter, tally),
      byFunction: byKey((r) => r.fn, tally),
      wrong: filter(
        (r) => r.verdict === "wrong",
        array((r) => r.fn),
      ),
    });

    expect({ ...scores, byFunction: [...scores.byFunction] }).toEqual({
      total: { correct: 2, wrong: 1, missed: 1 },
      byParameter: {
        height: { correct: 2, wrong: 0, missed: 1 },
        orientation: { correct: 0, wrong: 0, missed: 0 },
        stance: { correct: 0, wrong: 1, missed: 0 },
      },
      byFunction: [
        ["В", { correct: 1, wrong: 1, missed: 0 }],
        ["Л", { correct: 1, wrong: 0, missed: 1 }],
      ],
      wrong: ["В"],
    });
  });

  test("groupBy, orderBy and a user-defined operator", () => {
    expect(
      from(rows)
        .groupBy("fn", "parameter")
        .agg({ n: count(), correct: sum((r) => Number(r.verdict === "correct")) })
        .orderBy(
          desc((r) => r.n),
          asc((r) => r.fn),
        )
        .toArray(),
    ).toEqual([
      { fn: "Л", parameter: "height", n: 2, correct: 1 },
      { fn: "В", parameter: "height", n: 1, correct: 1 },
      { fn: "В", parameter: "stance", n: 1, correct: 0 },
    ]);

    const top =
      <T>(n: number, key: (row: T) => number) =>
      (query: Query<T>) =>
        query.orderBy(desc(key)).limit(n);
    expect(
      from(rows)
        .groupBy("fn")
        .agg({ n: count() })
        .pipe(top(1, (r) => r.n))
        .toArray(),
    ).toEqual([{ fn: "В", n: 2 }]);
  });
});

describe("windows", () => {
  const pairs = [
    { club: "ЛИ", quadra: "Альфа", score: 5 },
    { club: "ЛС", quadra: "Бета", score: 2 },
    { club: "ЛИ", quadra: "Гамма", score: 5 },
    { club: "ЛС", quadra: "Дельта", score: 7 },
    { club: "ЛИ", quadra: "Дельта", score: 1 },
  ];

  test("the best pair of every club, ties included", () => {
    expect(
      from(pairs)
        .window({ partitionBy: (p) => p.club, orderBy: desc((p) => p.score) }, { rank: rank() })
        .where((p) => p.rank === 1)
        .select((p) => [p.club, p.quadra])
        .toArray(),
    ).toEqual([
      ["ЛИ", "Альфа"],
      ["ЛИ", "Гамма"],
      ["ЛС", "Дельта"],
    ]);
  });

  test("ranking functions and a running sum", () => {
    expect(
      from(pairs)
        .window(
          { partitionBy: (p) => p.club, orderBy: desc((p) => p.score) },
          {
            n: rowNumber(),
            rank: rank(),
            dense: denseRank(),
            running: sum((p) => p.score),
            prev: lag((p) => p.score),
            next: lead((p) => p.score),
          },
        )
        .select((p) => [p.quadra, p.n, p.rank, p.dense, p.running, p.prev, p.next])
        .toArray(),
    ).toEqual([
      ["Альфа", 1, 1, 1, 5, null, 5],
      ["Бета", 2, 2, 2, 9, 7, null],
      ["Гамма", 2, 1, 1, 10, 5, 1],
      ["Дельта", 1, 1, 1, 7, null, 2],
      ["Дельта", 3, 3, 2, 11, 5, null],
    ]);
  });

  test("a total and a moving average", () => {
    expect(
      from(pairs)
        .window({}, { total: sum((p) => p.score), n: count() })
        .window({ orderBy: asc((p) => p.quadra), frame: [-1, 0] }, { moving: avg((p) => p.score) })
        .select((p) => [p.quadra, p.score, p.total, p.n, p.moving])
        .toArray(),
    ).toEqual([
      ["Альфа", 5, 20, 5, 5],
      ["Бета", 2, 20, 5, 3.5],
      ["Гамма", 5, 20, 5, 3.5],
      ["Дельта", 7, 20, 5, 6],
      ["Дельта", 1, 20, 5, 4],
    ]);
  });
});
