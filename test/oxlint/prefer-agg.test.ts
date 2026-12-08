import { rule, tester } from "./tester.ts";

const passes = (rows: string, count: number) => ({ messageId: "passes", data: { rows, count } });

tester.run("prefer-agg", rule("prefer-agg"), {
  valid: [
    {
      name: "two totals over a collection",
      code: `
        const total = orders.reduce((sum, order) => sum + order.total, 0);
        const paid = orders.filter((order) => order.paid).length;
      `,
    },
    {
      name: "totals over different collections",
      code: `
        const a = orders.reduce((sum, order) => sum + order.total, 0);
        const b = refunds.reduce((sum, refund) => sum + refund.total, 0);
        const c = lines.filter((line) => line.qty > 1).length;
      `,
    },
    {
      name: "collections of the same name in different functions",
      code: `
        function first(rows) {
          return rows.reduce((sum, row) => sum + row.a, 0) + rows.filter((row) => row.b).length;
        }
        function second(rows) {
          return rows.reduce((sum, row) => sum + row.c, 0);
        }
      `,
    },
    {
      name: "calls that do not fold the collection into a value",
      code: `
        const open = tickets.filter((ticket) => ticket.open);
        const ids = tickets.map((ticket) => ticket.id);
        const any = tickets.some((ticket) => ticket.open);
        const total = tickets.reduce((sum, ticket) => sum + ticket.hours, 0);
      `,
    },
  ],
  invalid: [
    {
      name: "three totals computed in three passes",
      code: `
        function summary(scored) {
          const exact = scored.filter((entry) => entry.exact).length;
          const positions = scored.reduce((sum, entry) => sum + entry.correctPositions, 0);
          const known = scored.reduce((sum, entry) => sum + entry.knownPositions, 0);
          return { exact, positions, known };
        }
      `,
      errors: [passes("scored", 3)],
    },
    {
      name: "a helper closure and filtered folds still pass over the same collection",
      code: `
        function summary(scored) {
          const matches = (metric) => scored.filter((entry) => entry[metric]).length;
          const best = Math.max(...scored.map((entry) => entry.score));
          const paid = scored.filter((entry) => entry.paid).reduce((sum, entry) => sum + entry.total, 0);
          return { exact: matches("exact"), best, paid };
        }
      `,
      errors: [passes("scored", 3)],
    },
    {
      name: "a lower threshold from the options",
      options: [{ min: 2 }],
      code: `
        const total = data.orders.reduce((sum, order) => sum + order.total, 0);
        const paid = data.orders.filter((order) => order.paid).length;
      `,
      errors: [passes("data.orders", 2)],
    },
  ],
});
