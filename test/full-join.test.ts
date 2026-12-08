import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { fullJoin } from "../src/index.ts";

type Reference = { caseId: string; expected: string | null };
const before: Reference[] = [
  { caseId: "a", expected: "x" },
  { caseId: "b", expected: "y" },
  { caseId: "c", expected: "z" },
];
const after: Reference[] = [
  { caseId: "b", expected: "w" },
  { caseId: "c", expected: "z" },
  { caseId: "d", expected: "v" },
];

describe("fullJoin", () => {
  test("on two keys, keeps matches and the unmatched rows of both sides, null in place of the other", () => {
    const rows = fullJoin(
      { before },
      { after },
      (b) => b.caseId,
      (a) => a.caseId,
    ).toArray();

    expect(rows).toEqual([
      { before: before[0], after: null },
      { before: before[1], after: after[0] },
      { before: before[2], after: after[1] },
      { before: null, after: after[2] },
    ]);
    expectTypeOf(rows).toEqualTypeOf<
      (
        | { before: Reference; after: Reference }
        | { before: null; after: Reference }
        | { before: Reference; after: null }
      )[]
    >();
  });

  test("a null on one side proves the other side present", () => {
    const changed = fullJoin(
      { before },
      { after },
      (b) => b.caseId,
      (a) => a.caseId,
    )
      .where((row) => row.before?.expected !== row.after?.expected)
      .select((row) => ({
        caseId: row.before === null ? row.after.caseId : row.before.caseId,
        kind: row.before === null ? "added" : row.after === null ? "removed" : "changed",
      }))
      .toArray();

    expect(changed).toEqual([
      { caseId: "a", kind: "removed" },
      { caseId: "b", kind: "changed" },
      { caseId: "d", kind: "added" },
    ]);
    expectTypeOf(changed).toEqualTypeOf<{ caseId: string; kind: string }[]>();
  });

  test("on a predicate, every left row meets every right row", () => {
    type Span = { id: string; start: number; end: number };
    const fragments: Span[] = [
      { id: "f1", start: 1, end: 4 },
      { id: "f2", start: 12, end: 15 },
      { id: "f3", start: 8, end: 12 },
    ];
    const questions: Span[] = [
      { id: "q1", start: 0, end: 10 },
      { id: "q2", start: 10, end: 20 },
      { id: "q3", start: 30, end: 40 },
    ];

    const rows = fullJoin(
      { fragment: fragments },
      { question: questions },
      (fragment, question) => fragment.start >= question.start && fragment.end <= question.end,
    ).toArray();

    expect(rows.map((row) => [row.fragment?.id ?? null, row.question?.id ?? null])).toEqual([
      ["f1", "q1"],
      ["f2", "q2"],
      ["f3", null],
      [null, "q3"],
    ]);
    expectTypeOf(rows).toEqualTypeOf<
      (
        | { fragment: Span; question: Span }
        | { fragment: null; question: Span }
        | { fragment: Span; question: null }
      )[]
    >();
  });

  test("empty sides give the rows of the other side alone", () => {
    expect(fullJoin({ a: [] as number[] }, { b: [1] }, (a, b) => a === b).toArray()).toEqual([
      { a: null, b: 1 },
    ]);
    expect(fullJoin({ a: [1] }, { b: [] as number[] }, (a, b) => a === b).toArray()).toEqual([
      { a: 1, b: null },
    ]);
  });

  test("keys of types that cannot match are a type error", () => {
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
  });

  test("one key selector alone is rejected, not taken for a predicate that accepts every pair", () => {
    // @ts-expect-error a predicate takes both rows
    expect(() => fullJoin({ before }, { after }, (b) => b.caseId)).toThrow(
      "join predicate takes both rows",
    );
  });

  test("each side needs exactly one alias, and the aliases must differ", () => {
    expect(() =>
      fullJoin(
        { before, after },
        { after },
        // @ts-expect-error two aliases on the left
        (b, a) => b === a,
      ),
    ).toThrow("exactly one alias");
    expect(() =>
      fullJoin(
        { side: before },
        { side: after },
        // @ts-expect-error the same alias on both sides
        (b, a) => b === a,
      ),
    ).toThrow("different aliases");
  });
});
