import { rule, tester } from "./tester.ts";

const neighbour = (rows: string, fn: "lag" | "lead", key: string) => ({
  messageId: "neighbour",
  data: { rows, fn, key, which: fn === "lag" ? "previous" : "next" },
});

tester.run("prefer-window", rule("prefer-window"), {
  valid: [
    {
      name: "the best rows of one collection, outside any pass over groups",
      code: `
        const max = Math.max(...scores.map((s) => s.points));
        const winners = scores.filter((s) => s.points === max);
        const latest = [...events].sort((a, b) => b.at - a.at)[0];
      `,
    },
    {
      name: "a sort of another collection inside a pass, or a sort that is not picked from",
      code: `
        const firsts = groups.map((group) => [...defaults].sort(byName)[0]);
        const sorted = groups.map((group) => [...group.items].sort(byName));
      `,
    },
    {
      name: "code that runs in a browser page",
      code: `
        await page.evaluate(() =>
          lines.map((line, index) =>
            lines[index - 1]?.block === line.block ? line.top - lines[index - 1].top : 0,
          ),
        );
      `,
    },
    {
      name: "the same position in another collection",
      code: `
        const pairs = names.map((name, index) => [name, ages[index + 1]]);
      `,
    },
    {
      name: "the row's own position, a fixed position or a computed one",
      code: `
        const same = points.map((point, index) => points[index]);
        const first = points.map((point) => point.value - points[0].value);
        const sparse = points.map((point, index) => points[index * 2]);
      `,
    },
    {
      name: "an index that is not the position of the row",
      code: `
        const shifted = points.map((point) => points[offset + 1]);
      `,
    },
    {
      name: "a neighbour read in one pass over one array, without groups: plain JavaScript",
      code: `
        const sections = headings.map((heading, index) => ({
          ...heading,
          end: headings[index + 1]?.start ?? text.length,
        }));
        const changes = points.map((point, i) => (i === 0 ? 0 : point.value - points[i - 1]!.value));
        const gaps = data.events.map((event, i, all) => (all[i - 1] ? event.at - all[i - 1].at : 0));
      `,
    },
    {
      name: "a neighbour compared on a column and nothing else read: dropping repeats",
      code: `
        const deduped = points.filter((point, i) => points[i - 1]?.value !== point.value);
      `,
    },
  ],
  invalid: [
    {
      name: "the best rows of each group, ties included: a greatest value and a filter on it",
      code: `
        const selected = clubs.flatMap((club) => {
          const candidates = pairs.filter((pair) => pair.club === club);
          const max = Math.max(...candidates.map((pair) => pair.score));
          return candidates.filter((pair) => pair.score === max);
        });
      `,
      errors: [{ messageId: "best", data: { rows: "candidates", outer: "clubs" } }],
    },
    {
      name: "the best row of each group picked by sorting it",
      code: `
        const usual = [...counts].map(([id, byNumber]) => {
          const [number] = [...byNumber].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!;
          return [id, number];
        });
      `,
      errors: [{ messageId: "sorted", data: { rows: "byNumber", outer: "[...counts]" } }],
    },
    {
      name: "the previous row of the same group: a partition and the value it lags",
      code: `
        const gains = scores.map((score, i) =>
          scores[i - 1]?.player === score.player ? score.points - scores[i - 1].points : null,
        );
      `,
      errors: [neighbour("scores", "lag", "player")],
    },
    {
      name: "the next row of the same group, through the callback's array and a destructured row",
      code: `
        const ends = data.sections.map(({ chapter, start }, i, all) => ({
          start,
          end: all[i + 1]?.chapter === chapter ? all[i + 1].start : null,
        }));
      `,
      errors: [neighbour("data.sections", "lead", "chapter")],
    },
  ],
});
