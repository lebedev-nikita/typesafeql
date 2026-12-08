import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import { from, fullJoin } from "../src/index.ts";

type Block = { id: string; questionId: string; text: string };
type Bookmark = { id: number; blockId: string };
type Mark = { place: number; field: string; value: string };

const blocks: Block[] = [
  { id: "b1", questionId: "q1", text: "one" },
  { id: "b2", questionId: "q2", text: "two" },
];
const bookmarks: Bookmark[] = [
  { id: 1, blockId: "b2" },
  { id: 2, blockId: "b9" },
  { id: 3, blockId: "b1" },
];
const marks: Mark[] = [
  { place: 1, field: "height", value: "tall" },
  { place: 1, field: "stance", value: "wide" },
  { place: 2, field: "height", value: "short" },
];

describe("join keys given by column names", () => {
  test("a pair { left: right } joins the left column to the right one", () => {
    const rows = from(bookmarks)
      .join({ block: blocks }, { blockId: "id" })
      .select((row) => [row.id, row.block.text])
      .toArray();

    expect(rows).toEqual([
      [1, "two"],
      [3, "one"],
    ]);
    expectTypeOf(
      from(bookmarks).join({ block: blocks }, { blockId: "id" }).toArray(),
    ).toEqualTypeOf<{ id: number; blockId: string; block: Block }[]>();
  });

  test("one name joins the columns of that name on both sides", () => {
    const rows = from([{ place: 2 }, { place: 1 }, { place: 3 }])
      .joinMany({ marks }, "place")
      .select((row) => [row.place, row.marks.length])
      .toArray();

    expect(rows).toEqual([
      [2, 1],
      [1, 2],
      [3, 0],
    ]);
  });

  test("several pairs make a composite key, compared part by part", () => {
    const wanted = [
      { place: 1, name: "stance" },
      { place: 2, name: "stance" },
      { place: 2, name: "height" },
    ];

    const rows = from(wanted)
      .leftJoin({ mark: marks }, { place: "place", name: "field" })
      .select((row) => row.mark?.value ?? null)
      .toArray();

    expect(rows).toEqual(["wide", null, "short"]);
  });

  test("every join by key takes them", () => {
    const lines = [{ blockId: "b1" }, { blockId: "b9" }];

    expect(
      from(lines)
        .joinOne({ block: blocks }, { blockId: "id" })
        .select((line) => line.block?.text ?? null)
        .toArray(),
    ).toEqual(["one", null]);
    expect(() => from(lines).joinOneUnsafe({ block: blocks }, { blockId: "id" }).toArray()).toThrow(
      new RangeError('joinOneUnsafe: 0 rows of "block" match the key "b9", exactly one is needed'),
    );
    expect(from(lines).semiJoin(blocks, { blockId: "id" }).toArray()).toEqual([{ blockId: "b1" }]);
    expect(from(lines).antiJoin(blocks, { blockId: "id" }).toArray()).toEqual([{ blockId: "b9" }]);
    expect(
      fullJoin({ line: lines }, { block: blocks }, { blockId: "id" })
        .select((row) => [row.line?.blockId ?? null, row.block?.id ?? null])
        .toArray(),
    ).toEqual([
      ["b1", "b1"],
      ["b9", null],
      [null, "b2"],
    ]);
  });

  test("a column either side lacks, or columns of types that cannot match, are type errors", () => {
    // @ts-expect-error the blocks have no column "blockId"
    from(bookmarks).join({ block: blocks }, "blockId");
    // @ts-expect-error the bookmarks have no column "questionId"
    from(bookmarks).join({ block: blocks }, { questionId: "id" });
    // @ts-expect-error the blocks have no column "block"
    from(bookmarks).join({ block: blocks }, { blockId: "block" });
    // @ts-expect-error a number column cannot match a string column
    from(bookmarks).join({ block: blocks }, { id: "id" });
    // @ts-expect-error the columns named "id" have types that cannot match
    from(bookmarks).semiJoin(blocks, "id");
    expect(() =>
      // @ts-expect-error a sources object needs exactly one alias
      from(bookmarks).join({ block: blocks, other: blocks }, { blockId: "id" }),
    ).toThrow(TypeError);
  });

  test("an empty object of pairs is a TypeError when the query is built", () => {
    expect(() => from(bookmarks).join({ block: blocks }, {})).toThrow(
      new TypeError("A join on columns needs at least one pair { leftColumn: rightColumn }"),
    );
  });
});
