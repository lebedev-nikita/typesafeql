import { rule, tester } from "./tester.ts";

const accumulate = (rows: string) => ({ messageId: "accumulate", data: { rows } });

tester.run("prefer-group-by", rule("prefer-group-by"), {
  valid: [
    {
      name: "an index built under a glued key without reading its entries, and a key of one value",
      code: `
        const byCase = new Map<string, Run>();
        for (const run of runs) byCase.set(\`\${run.id}:\${run.caseId}\`, run);
        const byId = new Map<string, Row[]>();
        for (const row of rows) byId.set(\`\${row.id}\`, [...(byId.get(\`\${row.id}\`) ?? []), row]);
      `,
    },
    {
      name: "records added column by column over a fixed list of columns",
      code: `
        const columns = [{ key: "low" }, { key: "high" }] as const;
        for (const row of rows) {
          const previous = merged.get(row.id);
          for (const { key } of columns) previous.counts[key] += row.counts[key];
        }
      `,
    },
    {
      name: "code that runs in a browser page",
      code: `
        await page.evaluate(() => {
          const counts = new Map();
          for (const node of nodes) counts.set(node.tagName, (counts.get(node.tagName) ?? 0) + 1);
          return [...counts];
        });
      `,
    },
    {
      name: "grouping rows into arrays, which Map.groupBy already does",
      code: `
        for (const row of rows) groups.set(row.team, [...(groups.get(row.team) ?? []), row]);
        for (const row of rows) (lists[row.team] ??= []).push(row);
        for (const row of rows) {
          const list = byTeam.get(row.team) ?? [];
          byTeam.set(row.team, list);
          list.push(row);
        }
        const grouped = rows.reduce((acc, row) => {
          acc[row.team] = [...(acc[row.team] ?? []), row];
          return acc;
        }, {});
      `,
    },
    {
      name: "building an index, one row per key",
      code: `
        for (const product of products) byId.set(product.id, product);
        for (const product of products) bySku[product.sku] = product;
      `,
    },
    {
      name: "arithmetic on positions rather than on keys of the rows",
      code: `
        for (let i = 0; i < xs.length; i++) out[i] += xs[i];
        xs.forEach((x, i) => {
          out[i] += x;
        });
        totals[key] += 1;
      `,
    },
    {
      name: "a state per key that is fetched or created but never totalled",
      code: `
        for (const question of questions) {
          let state = sections.get(question.sectionId);
          if (!state) {
            state = { seen: new Set(), previous: null };
            sections.set(question.sectionId, state);
          }
          state.seen.add(question.groupId);
          state.previous = question.groupId;
        }
        for (const row of rows) {
          const cases = byRun.get(row.runId) ?? new Map();
          byRun.set(row.runId, cases);
          cases.set(row.caseId, row.text);
        }
        for (const input of inputs) {
          let child = node.children.get(input);
          if (!child) node.children.set(input, (child = { children: new WeakMap() }));
          node = child;
        }
      `,
    },
    {
      name: "a variable assigned from itself",
      code: `
        for (const row of rows) {
          let end = ends.get(row.id);
          end = end;
          ends.set(row.id, end);
        }
      `,
    },
    {
      name: "updating the row itself",
      code: `
        for (const row of rows) row[row.field] += 1;
      `,
    },
  ],
  invalid: [
    {
      name: "rows collected, or a state kept, per key glued into a string",
      code: `
        const functions = new Map<string, Answer[]>();
        for (const answer of read) {
          const key = \`\${answer.dossier}\\0\${answer.function}\`;
          functions.set(key, [...(functions.get(key) ?? []), answer]);
        }
        for (const sign of signs) {
          const key = [sign.value, sign.name].join("\\0");
          const named = names.get(key) ?? tally(sign.value);
          names.set(key, named);
        }
      `,
      errors: [
        { messageId: "compositeKey", data: { collection: "functions", rows: "read" } },
        { messageId: "compositeKey", data: { collection: "names", rows: "signs" } },
      ],
    },
    {
      name: "a Map of counters updated for every row",
      code: `
        const counts = new Map<string, number>();
        for (const ticket of tickets) counts.set(ticket.team, (counts.get(ticket.team) ?? 0) + 1);
      `,
      errors: [accumulate("tickets")],
    },
    {
      name: "a total read in one statement and written back in the next",
      code: `
        for (const ticket of tickets) {
          const hours = byTeam.get(ticket.team) ?? 0;
          byTeam.set(ticket.team, hours + ticket.hours);
        }
      `,
      errors: [accumulate("tickets")],
    },
    {
      name: "an object of totals, by assignment, compound assignment and increment",
      code: `
        tickets.forEach((ticket) => {
          totals[ticket.team] = (totals[ticket.team] ?? 0) + ticket.hours;
        });
        for (const row of rows) scores[row.domain] += row.score;
        for (const row of rows) seen[row.kind]++;
      `,
      errors: [accumulate("tickets"), accumulate("rows"), accumulate("rows")],
    },
    {
      name: "a reduce that folds into an object keyed by the row",
      code: `
        const perTeam = tickets.reduce((acc, ticket) => {
          acc[ticket.team] = (acc[ticket.team] ?? 0) + 1;
          return acc;
        }, {});
      `,
      errors: [accumulate("tickets")],
    },
    {
      name: "several accumulators in one pass are reported once",
      code: `
        for (const row of rows) {
          total[row.verdict] += 1;
          byParameter[row.parameter][row.verdict] += 1;
          counted(byFunction, row.fn)[row.verdict] += 1;
        }
      `,
      errors: [accumulate("rows")],
    },
    {
      name: "a group object fetched or created, then updated",
      code: `
        for (const order of orders) {
          let group = groups.get(order.country);
          if (group === undefined) {
            group = { orders: 0, revenue: 0 };
            groups.set(order.country, group);
          }
          group.orders += 1;
          group.revenue += order.total;
        }
      `,
      errors: [accumulate("orders")],
    },
    {
      name: "text joined per key, and a vector of totals read through a variable",
      code: `
        for (const row of rows) {
          materials.set(row.runId, \`\${materials.get(row.runId) ?? ""}\\n\${row.text}\`);
        }
        for (const answer of answers) {
          const row = votes.get(answer.function) ?? [0, 0, 0, 0];
          votes.set(
            answer.function,
            row.map((sum, index) => sum + answer.votes[index]),
          );
        }
      `,
      errors: [accumulate("rows"), accumulate("answers")],
    },
    {
      name: "a key taken from an outer pass",
      code: `
        for (const order of orders) {
          for (const line of order.lines) spent[order.customerId] += line.amount;
        }
      `,
      errors: [accumulate("orders")],
    },
  ],
});
