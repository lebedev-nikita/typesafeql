import { rule, tester } from "./tester.ts";

const scan = (inner: string, outer: string, method: string, operator: string) => ({
  messageId: "scan",
  data: { inner, outer, method, operator },
});

const index = (name: string, outer: string, operator: string) => ({
  messageId: "index",
  data: { index: name, outer, operator },
});

tester.run("prefer-join", rule("prefer-join"), {
  valid: [
    {
      name: "a lookup in a typesafeql index: the query that built it chose not to join",
      code: `
        const marks = from(markRows).toIndex((m) => [m.place, m.field], (m) => m.value);
        const byId = from(products).toMap((p) => p.id);
        const rows = places.map((place) => ({
          height: marks.get([place.id, "height"]) ?? null,
          product: byId.get(place.productId) ?? null,
        }));
      `,
    },
    {
      name: "a lookup in a Map the function was given rather than built",
      code: `
        function price(lines: Line[], prices: ReadonlyMap<number, number>) {
          return lines.map((line) => prices.get(line.productId));
        }
      `,
    },
    {
      name: "a lookup that does not depend on the row, or runs outside any pass",
      code: `
        const byId = new Map(products.map((product) => [product.id, product]));
        const fallback = byId.get(defaultId);
        const same = lines.map(() => byId.get(defaultId));
      `,
    },
    {
      name: "a Map read and written in the same pass is an accumulator, not an index",
      code: `
        const counts = new Map<string, number>();
        for (const ticket of tickets) counts.set(ticket.team, (counts.get(ticket.team) ?? 0) + 1);
      `,
    },
    {
      name: "a search or a lookup that only keeps or drops rows, unless asked for",
      code: `
        const buyers = users.filter((user) => orders.find((order) => order.userId === user.id));
        const idle = users.filter((user) => !sessions.some((session) => session.userId === user.id));
        const byId = new Map(products.map((product) => [product.id, product]));
        const known = lines.filter((line) => byId.get(line.productId));
      `,
    },
    {
      name: "a predicate that only excludes the row's value matches nothing",
      code: `
        const others = options.map((value) => selected.filter((item) => item !== value));
      `,
    },
    {
      name: "a collection the pass itself grows: an algorithm, not a join",
      code: `
        for (const fragment of sorted) {
          let lane = 0;
          for (const other of placed) {
            if (fragment.start < other.end && fragment.end > other.start) lane = other.lane + 1;
          }
          placed.push({ ...fragment, lane });
        }
        for (const item of items) {
          if (!seen.find((other) => other.id === item.id)) seen.push(item);
        }
      `,
    },
    {
      name: "nested loops whose comparison sorts every pair instead of selecting pairs",
      code: `
        for (const value of values) {
          for (const group of groups) {
            shares[kindOf(group) === value ? "own" : "other"].push(group.length);
          }
        }
      `,
    },
    {
      name: "an entry fetched to be filled, not read",
      code: `
        const byQuestion = new Map(questions.map((question) => [question.id, []]));
        for (const content of contents) byQuestion.get(content.questionId)!.push(content);
      `,
    },
    {
      name: "a membership test",
      code: `
        const ids = new Set(orders.map((order) => order.userId));
        const known = new Map(users.map((user) => [user.id, user]));
        const buyers = users.filter((user) => ids.has(user.id) && known.has(user.id));
      `,
    },
    {
      name: "nested loops over a row's own collection, or without matching the rows",
      code: `
        for (const order of orders) {
          for (const line of order.lines) if (line.qty > order.minimum) big.push(line);
        }
        for (const size of sizes) {
          for (const color of colors) variants.push({ size, color });
        }
      `,
    },
    {
      name: "a search that does not depend on the row being mapped",
      code: `
        const first = products.find((product) => product.price > 10);
        const flagged = lines.map((line) => products.filter((product) => product.active));
      `,
    },
    {
      name: "a search of a collection the row itself holds",
      code: `
        const main = orders.map((order) => order.lines.find((line) => line.sku === order.mainSku));
        const big = orders.map((order) => {
          const lines = order.lines;
          return lines.filter((line) => line.qty > order.minimum);
        });
      `,
    },
    {
      name: "a search of a collection the row selects, or of a collection by membership in the row's",
      code: `
        for (const name of names) {
          const changed = [...next[name]].filter(([key, row]) => before?.[name].get(key) !== row);
        }
        const missing = cases.map(({ covered }) => expected.filter((theme) => !covered.has(theme)));
        const tagged = posts.map((post) => tags.filter((tag) => post.tagIds.includes(tag.id)));
      `,
    },
    {
      name: "a lookup helper, which is not itself a pass over a collection",
      code: `
        function productOf(line) {
          return products.find((product) => product.id === line.productId);
        }
      `,
    },
    {
      name: "a pass over a small fixed list: a literal, or the keys of a constant",
      code: `
        for (const [title, training] of [["Training", true], ["Test", false]] as const) {
          const own = rows.filter((row) => row.training === training);
        }
        const levels = ["high", "medium", "low"] as const;
        const byLevel = levels.map((level) => candidates.filter((c) => c.level === level));
        const SPLITS: Record<Split, { title: string }> = { a: { title: "A" }, b: { title: "B" } };
        for (const [split, { title }] of Object.entries(SPLITS)) {
          report(title, run.cases.filter((entry) => entry.split === split));
        }
      `,
    },
    {
      name: "a pass over the keys of an imported constant",
      code: `
        import { THEMES } from "./themes";
        const perTheme = Object.keys(THEMES).flatMap((theme) =>
          refer.filter((item) => item.function === theme),
        );
      `,
    },
    {
      name: "code that runs in a browser page, where the library cannot be imported",
      code: `
        const points = await paragraph.evaluate((element) =>
          offsets.map((at) => nodes.find((node) => node.start === at)),
        );
        await page.$$eval("p", (paragraphs) =>
          paragraphs.map((p) => marks.filter((mark) => mark.id === p.id)),
        );
        await page.waitForFunction(() => {
          for (const line of lines) for (const box of boxes) if (box.top === line.top) return true;
        });
      `,
    },
    {
      name: "a Map filled outside any pass over a collection: a cache, not an index",
      code: `
        const texts = new Map<string, string>();
        yield* Effect.forEach(paths, (path) => Effect.gen(function* () {
          texts.set(path, yield* readFile(path));
        }));
        const links = paths.flatMap((path) => linksOf(texts.get(path)));
        const sizes = new Map<string, number>();
        function sizeOf(file: string) {
          if (!sizes.has(file)) sizes.set(file, statSync(file).size);
          return sizes.get(file);
        }
        const total = files.map((file) => sizes.get(file.path));
      `,
    },
    {
      name: "totals kept per key in one pass and read in another: an accumulator, not an index",
      code: `
        const votes = new Map<string, number[]>();
        for (const answer of answers) {
          const row = votes.get(answer.function) ?? [0, 0, 0, 0];
          votes.set(answer.function, row.map((sum, i) => sum + answer.votes[i]));
        }
        const totals = orders.map((order) => order.reduce((sum, name, i) => sum + (votes.get(name)?.[i] ?? 0), 0));
      `,
    },
    {
      name: "a scan that carries a state from row to row and branches on it",
      code: `
        let offset = 0;
        let fence: string | null = null;
        for (const line of lines) {
          const onLine = comments.filter((c) => c.start >= offset && c.start < offset + line.length);
          if (fence) for (const comment of onLine) fenced.add(comment.start);
          const marker = line.match(/^(\`{3,})/u)?.[1];
          if (marker) fence = fence === marker ? null : marker;
          offset += line.length;
        }
      `,
    },
    {
      name: "a search on a condition without a key equality: ranges, offsets, membership, alternatives",
      code: `
        const located = data.fragments.map(({ start, end, id }) => ({
          id,
          question: data.questions.find((q) => start >= q.start && end <= q.end)?.id,
        }));
        const shifts = selectors.map((s) => edits.filter((e) => e.end <= s.start).length);
        const owners = fragments.map((f) => annotations.find((a) => a.targets.includes(f.id)));
        const matches = dossiers.map((d) => entries.filter((e) => e.id === d.key || e.name === d.name));
        for (const fragment of fragments) {
          for (const question of questions) {
            if (fragment.start >= question.start && fragment.end <= question.end) out.push(question);
          }
        }
      `,
    },
    {
      name: "a collection split over a list of keys: grouping, not a join",
      code: `
        const batches = functions.flatMap((theme) => answers.filter((a) => a.function === theme));
        const counts = groupOrder.map((group) => cases.filter((c) => (c.group ?? "training") === group).length);
      `,
    },
    {
      name: "a search whose miss throws the author's own error",
      code: `
        for (const bookmark of bookmarks) {
          const match = children.find((c) => c.id === bookmark.childId);
          if (!match) throw new Error(\`Bookmark \${bookmark.id} crosses questions\`);
          bookmark.blockId = match.blockId;
        }
        const byId = new Map(blocks.map((block) => [block.id, block]));
        const placed = fragments.map((fragment) => {
          const block = byId.get(fragment.blockId);
          if (block === undefined) throw new Error("no block");
          return { fragment, block };
        });
      `,
    },
    {
      name: "the same position in another array used as a value, not as a row",
      code: `
        const sums = left.map((x, i) => x + right[i]);
        const shifted = rows.map((row, i) => others[i + 1]?.name);
        const labelled = rows.map((row, i) => ({ row, label: LABELS[i].text }));
        const own = rows.map((row, i) => row.cells[i].value);
        const LABELS = [{ text: "a" }, { text: "b" }];
      `,
    },
    {
      name: "an existence check outside a filter",
      code: `
        const marked = users.map((user) => ({
          ...user,
          active: sessions.some((session) => session.userId === user.id),
        }));
      `,
    },
  ],
  invalid: [
    {
      name: "find over another collection inside map, matching on the row",
      code: `
        const named = lines.map((line) => ({
          ...line,
          product: products.find((product) => product.id === line.productId),
        }));
      `,
      errors: [scan("products", "lines", "find", "leftJoin")],
    },
    {
      name: "filter over another collection inside map attaches children",
      code: `
        const nested = customers.map((customer) => ({
          ...customer,
          orders: orders.filter((order) => order.customerId === customer.id),
        }));
      `,
      errors: [scan("orders", "customers", "filter", "joinMany")],
    },
    {
      name: "inside a for…of loop, flatMap and reduce",
      code: `
        for (const line of lines) {
          out.push(products.find((product) => product.id === line.productId));
        }
        const flat = lines.flatMap((line) => products.filter((p) => p.id === line.productId));
        const total = lines.reduce(
          (sum, line) => sum + (products.find((p) => p.id === line.productId)?.price ?? 0),
          0,
        );
      `,
      errors: [
        scan("products", "lines", "find", "leftJoin"),
        scan("products", "lines", "filter", "joinMany"),
        scan("products", "lines", "find", "leftJoin"),
      ],
    },
    {
      name: "a pass over an array spread from a collection is not over a fixed list",
      code: `
        const rows = [...byId.values()].map((row) => statistics.find((s) => s.id === row.id));
      `,
      errors: [scan("statistics", "[...byId.values()]", "find", "leftJoin")],
    },
    {
      name: "a total kept across rows is not a state the scan branches on",
      code: `
        let total = 0;
        for (const line of lines) {
          total += products.find((product) => product.id === line.productId)?.price ?? 0;
          if (line.qty > 1) total += 1;
        }
      `,
      errors: [scan("products", "lines", "find", "leftJoin")],
    },
    {
      name: "a key equality next to other conditions is still a join on that key",
      code: `
        const priced = lines.map((line) =>
          prices.find((p) => p.sku === line.sku && p.from <= line.at && line.at < p.to),
        );
      `,
      errors: [scan("prices", "lines", "find", "leftJoin")],
    },
    {
      name: "a list of records destructured is not a list of keys",
      code: `
        const perQuestion = Object.entries(questions).map(([id, question]) =>
          answers.filter((answer) => answer.questionId === id),
        );
      `,
      errors: [scan("answers", "Object.entries(questions)", "filter", "joinMany")],
    },
    {
      name: "a destructured row and collections reached through an object",
      code: `
        const located = data.fragments.map(({ questionId, id }) => ({
          id,
          question: data.questions.find((q) => q.id === questionId)?.title,
        }));
      `,
      errors: [scan("data.questions", "data.fragments", "find", "leftJoin")],
    },
    {
      name: "with the semiJoins option, a search or a lookup that keeps or drops rows",
      options: [{ semiJoins: true }],
      code: `
        const buyers = users.filter((user) => orders.find((order) => order.userId === user.id));
        const idle = users.filter((user) => !sessions.some((session) => session.userId === user.id));
        const byId = new Map(products.map((product) => [product.id, product]));
        const known = lines.filter((line) => byId.get(line.productId));
      `,
      errors: [
        scan("orders", "users", "find", "semiJoin"),
        scan("sessions", "users", "some", "antiJoin"),
        index("byId", "lines", "semiJoin"),
      ],
    },
    {
      name: "a match asserted with !: joinOneUnsafe keeps the error loud",
      code: `
        const views = fragments.map((fragment) => {
          const block = blocks.find((b) => b.id === fragment.blockId)!;
          return { fragment, block };
        });
        const statuses = new Map(checked.map((status) => [status.label, status]));
        const sealed = cases.map((item) => ({ ...item, status: statuses.get(item.label)! }));
      `,
      errors: [
        { messageId: "asserted", data: { search: "blocks.find(…)", outer: "fragments" } },
        { messageId: "asserted", data: { search: "statuses.get(…)", outer: "cases" } },
      ],
    },
    {
      name: "a Map built from one collection and read for every row of another",
      code: `
        const byId = new Map(products.map((product) => [product.id, product]));
        const named = lines.map((line) => ({ ...line, product: byId.get(line.productId) }));
      `,
      errors: [index("byId", "lines", "leftJoin")],
    },
    {
      name: "a Map filled in one loop and read in another",
      code: `
        const byId = new Map<number, Product>();
        for (const product of products) byId.set(product.id, product);
        for (const line of lines) {
          const product = byId.get(line.productId);
          if (product) out.push({ ...line, name: product.name });
        }
      `,
      errors: [index("byId", "lines", "leftJoin")],
    },
    {
      name: "an object index, built by fromEntries or filled by assignment",
      code: `
        const byId = Object.fromEntries(products.map((product) => [product.id, product]));
        const named = lines.map((line) => byId[line.productId]?.name);
        const bySku: Record<string, Product> = {};
        for (const product of products) bySku[product.sku] = product;
        const skus = lines.map((line) => bySku[line.sku]);
      `,
      errors: [index("byId", "lines", "leftJoin"), index("bySku", "lines", "leftJoin")],
    },
    {
      name: "a grouped index read for every row attaches children",
      code: `
        const byCustomer = Map.groupBy(orders, (order) => order.customerId);
        const nested = customers.map((customer) => ({
          ...customer,
          orders: byCustomer.get(customer.id) ?? [],
        }));
      `,
      errors: [index("byCustomer", "customers", "joinMany")],
    },
    {
      name: "an index filled entry by entry in one pass and read in another holds many rows per key",
      code: `
        const byQuestion = new Map(questions.map((question) => [question.id, []]));
        for (const content of contents) byQuestion.get(content.questionId)!.push(content);
        const projected = questions.map((question) => project(question, byQuestion.get(question.id)!));
      `,
      errors: [index("byQuestion", "questions", "joinMany")],
    },
    {
      name: "an index that collects rows per key, reading and rewriting each entry, holds many rows",
      code: `
        const byTarget = new Map<string, Annotation[]>();
        for (const annotation of annotations) {
          const group = byTarget.get(annotation.target) ?? [];
          group.push(annotation);
          byTarget.set(annotation.target, group);
        }
        const members = new Map<string, string[]>();
        for (const question of questions)
          members.set(question.groupId, [...(members.get(question.groupId) ?? []), question.id]);
        const views = fragments.map((fragment) => byTarget.get(fragment.id) ?? []);
        const numbers = groups.map((group) => members.get(group.id)?.length);
      `,
      errors: [index("byTarget", "fragments", "joinMany"), index("members", "groups", "joinMany")],
    },
    {
      name: "one index read twice in a pass is reported once",
      code: `
        const byId = new Map(products.map((product) => [product.id, product]));
        const named = lines.map((line) => [byId.get(line.productId)?.name, byId.get(line.productId)?.price]);
      `,
      errors: [index("byId", "lines", "leftJoin")],
    },
    {
      name: "a lookup by a key glued into a string, whatever built the index",
      code: `
        const clubs = byCase(clubRows);
        const cases = rows.map((row) => {
          const key = \`\${row.runId}\\u0000\${row.caseId}\`;
          return { ...row, clubs: clubs.get(key) ?? [] };
        });
        const prices = rows.map((row) => priceOf[\`\${row.sku}:\${row.region}\`]);
      `,
      errors: [
        {
          messageId: "compositeKey",
          data: { index: "clubs", outer: "rows", operator: "joinMany" },
        },
        {
          messageId: "compositeKey",
          data: { index: "priceOf", outer: "rows", operator: "leftJoin" },
        },
      ],
    },
    {
      name: "an index read as an array attaches children: joinMany, whatever built it",
      code: `
        const byCustomer = loadIndex(orders);
        const nested = customers.map((customer) => ({
          ...customer,
          totals: (byCustomer.get(customer.id) ?? []).map((order) => order.total),
        }));
        const byRun = new Map<string, Case[]>(entriesOf(cases));
        const counts = runs.map((run) => byRun.get(run.id)?.length ?? 0);
      `,
      errors: [index("byRun", "runs", "joinMany")],
    },
    {
      name: "several indexes read in one pass are reported once, naming them all",
      code: `
        const clubs = new Map(clubRows.map((row) => [row.caseId, row]));
        const notes = new Map(noteRows.map((row) => [row.caseId, row]));
        const cases = rows.map((row) => ({
          ...row,
          club: clubs.get(row.caseId),
          note: notes.get(row.caseId),
          again: clubs.get(row.caseId),
        }));
      `,
      errors: [{ messageId: "indexes", data: { indexes: "`clubs`, `notes`", outer: "rows" } }],
    },
    {
      name: "a row of another collection at the same position: a zip",
      code: `
        const first = verdicts(before);
        verdicts(after).forEach((row, index) => {
          tally[first[index]!.verdict][row.verdict] += 1;
        });
        const pairs = answers.map((answer, i) => ({ answer, reading: readings[i].text }));
      `,
      errors: [
        {
          messageId: "position",
          data: { other: "first", outer: "verdicts(after)", operator: "zipUnsafe" },
        },
        { messageId: "position", data: { other: "readings", outer: "answers", operator: "zip" } },
      ],
    },
    {
      name: "nested loops that match the rows of two collections on a key, among other conditions",
      code: `
        for (const fragment of fragments) {
          for (const question of questions) {
            if (fragment.documentId === question.documentId && fragment.start >= question.start) {
              out.push({ fragment: fragment.id, question: question.id });
            }
          }
        }
      `,
      errors: [{ messageId: "loop", data: { inner: "questions", outer: "fragments" } }],
    },
    {
      name: "nested loops without braces, inside a callback",
      code: `
        lines.forEach((line) => {
          for (const product of products) if (product.id === line.productId) out.push(product);
        });
      `,
      errors: [{ messageId: "loop", data: { inner: "products", outer: "lines" } }],
    },
  ],
});
