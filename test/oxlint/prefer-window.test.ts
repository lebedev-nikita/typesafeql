import { rule, tester } from "./tester.ts";

const neighbour = (rows: string, fn: "lag" | "lead") => ({
  messageId: "neighbour",
  data: { rows, fn, which: fn === "lag" ? "previous" : "next" },
});

tester.run("prefer-window", rule("prefer-window"), {
  valid: [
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
  ],
  invalid: [
    {
      name: "the next row read by position",
      code: `
        const sections = headings.map((heading, index) => ({
          ...heading,
          end: headings[index + 1]?.start ?? text.length,
        }));
      `,
      errors: [neighbour("headings", "lead")],
    },
    {
      name: "the previous row read by position",
      code: `
        const changes = points.map((point, i) => (i === 0 ? 0 : point.value - points[i - 1]!.value));
        const deduped = points.filter((point, i) => points[i - 1]?.value !== point.value);
      `,
      errors: [neighbour("points", "lag"), neighbour("points", "lag")],
    },
    {
      name: "through the array the callback receives",
      code: `
        const gaps = data.events.map((event, i, all) => (all[i - 1] ? event.at - all[i - 1].at : 0));
      `,
      errors: [neighbour("data.events", "lag")],
    },
  ],
});
