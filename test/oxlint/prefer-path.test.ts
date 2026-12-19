import { rule, tester } from "./tester.ts";

const path = (replacement: string) => ({ messageId: "path", data: { replacement } });
const joinKey = (replacement: string) => ({ messageId: "joinKey", data: { replacement } });
const sameJoinKey = (replacement: string) => ({
  messageId: "sameJoinKey",
  data: { replacement },
});

tester.run("prefer-path", rule("prefer-path"), {
  valid: [
    {
      name: "files that do not import typesafeql",
      code: `
        const total = sum((o) => o.total);
        const rows = db.select((r) => r.id).groupBy((r) => ({ k: r.k }));
      `,
    },
    {
      name: "queries already written with column names and dotted paths",
      code: `
        import { asc, avg, byKey, concat, count, desc, from, fullJoin, lag, lastValue, lead, max, min, recordUnsafe, sum } from "typesafeql";

        from(orders)
          .join({ customer: customers }, { customerId: "id" })
          .joinMany({ tags }, { "customer.id": "customerId" }, { select: "name" })
          .groupBy({ country: "customer.country", month: "month" })
          .agg({
            n: count(),
            total: sum("total"),
            mean: avg("total"),
            lo: min("total"),
            hi: max("total"),
            last: lastValue("status"),
            notes: concat("note", ", "),
            byMonth: byKey("month", sum("total")),
            byStatus: recordUnsafe(["paid", "refunded"], "status", count()),
          })
          .window({ partitionBy: ["country", "month"], orderBy: desc("total") }, { prev: lag("total"), next: lead("total") })
          .whereMax("total", { per: "country" })
          .distinct("country")
          .orderBy(asc("country"))
          .select({ country: "country", total: "total" })
          .toMap("country", "total");

        fullJoin({ a }, { b }, "id").toIndex("a.id", "b.id");
        from(orders).toRecord("id", "month");
      `,
    },
    {
      name: "predicates always take functions",
      code: `
        import { count, every, filter, from, some, sum } from "typesafeql";

        from(orders)
          .where((o) => o.active)
          .agg({
            n: count((o) => o.paid),
            all: every((o) => o.paid),
            any: some((o) => o.paid),
            rev: filter((o) => o.paid, sum("total")),
          });
      `,
    },
    {
      name: "identity selectors on primitive rows",
      code: `
        import { asc, from, sum } from "typesafeql";

        from(nums).orderBy(asc((n) => n)).whereMax((n) => n).agg(sum((n) => n));
      `,
    },
    {
      name: "computed expressions, spreads and method calls",
      code: `
        import { asc, derive, from, sum } from "typesafeql";

        from(orders)
          .select((o) => ({ ...o, doubled: o.total * 2 }))
          .orderBy(asc((o) => o.name.toLowerCase()))
          .agg({ ratio: derive({ a: sum("total") }, (r) => r.a) });
      `,
    },
    {
      name: "optional chaining without ?? null, or single-segment ?? null",
      code: `
        import { from } from "typesafeql";

        from(orders).select((o) => o.customer?.country);
        from(orders).select((o) => o.email ?? null);
      `,
    },
    {
      name: "selectors with type annotations, casts or non-null assertions",
      code: `
        import { count, from, recordUnsafe } from "typesafeql";

        const tally = recordUnsafe(shops, (r: Row) => r.verdict, count());
        from(sales).agg(recordUnsafe(shops, (s) => s.shop as Shop, count()));
        from(orders).select((o) => o.email!);
      `,
    },
    {
      name: "nested length or size properties, and paths deeper than 5 segments",
      code: `
        import { from } from "typesafeql";

        from(orders).select((o) => o.tags.length);
        from(orders).select((o) => o.set.size);
        from(orders).select((o) => o.a.b.c.d.e.f);
      `,
    },
    {
      name: "crossJoin lateral source, composite toIndex tuple, and asymmetric or duplicate-key joins",
      code: `
        import { from } from "typesafeql";

        from(posts).crossJoin({ tag: (p) => p.tags });
        from(marks).toIndex((m) => [m.place, m.field], "value");
        from(orders).join({ c: customers }, (o) => o.id, (c) => c.id.toLowerCase());
        from(orders).join({ c: customers }, (o) => [o.a, o.a], (c) => [c.x, c.y]);
        from(orders).leftJoin({ t: tiers }, (o, t) => o.total >= t.from);
      `,
    },
    {
      name: "calls on non-query objects even when typesafeql is imported",
      code: `
        import { from } from "typesafeql";

        void from;
        db.select((r) => r.id).groupBy((r) => ({ k: r.k }));
        db.join({ c: customers }, { id: "id" });
      `,
    },
    {
      name: "distinct, composite, shorthand, computed or spread join key objects",
      code: `
        import { from } from "typesafeql";

        from(orders).join({ c: customers }, { customerId: "id" });
        from(orders).join({ c: customers }, { country: "country", month: "month" });
        from(orders).join({ c: customers }, { id });
        from(orders).join({ c: customers }, { [k]: "id" });
        from(orders).join({ c: customers }, { ...base, id: "id" });
        from(orders).join({ c: customers }, { id: col });
      `,
    },
  ],
  invalid: [
    {
      name: "value and key aggregates with trivial selectors",
      code: `
        import { array, avg, byKey, concat, count, from, lastValue, max, min, recordUnsafe, sum } from "typesafeql";

        from(orders).agg({
          a: sum((o) => o.total),
          b: avg((o) => o.customer.tier),
          c: min(({ total }) => total),
          d: max((o) => o.customer?.tier ?? null),
          e: lastValue((o) => o.status),
          f: array((o) => o.id),
          g: concat((o) => o.month, ", "),
          h: byKey((o) => o.customer.country, count()),
          i: recordUnsafe(["paid", "refunded"], (o) => o.status, count()),
        });
      `,
      errors: [
        path('"total"'),
        path('"customer.tier"'),
        path('"total"'),
        path('"customer.tier"'),
        path('"status"'),
        path('"id"'),
        path('"month"'),
        path('"customer.country"'),
        path('"status"'),
      ],
    },
    {
      name: "asc, desc, lag, lead and window partitionBy",
      code: `
        import { asc, desc, from, lag, lead } from "typesafeql";

        from(orders)
          .window(
            { partitionBy: (o) => o.month, orderBy: desc((o) => o.total) },
            { prev: lag((o) => o.total), next: lead((o) => o.customer.tier) },
          )
          .window({ partitionBy: (o) => [o.customer.country, o.month] }, { prev: lag("total") })
          .orderBy(asc((o) => o.customer.country));
      `,
      errors: [
        path('"month"'),
        path('"total"'),
        path('"total"'),
        path('"customer.tier"'),
        path('["customer.country", "month"]'),
        path('"customer.country"'),
      ],
    },
    {
      name: "select, groupBy, distinct, whereMax, whereMin, toMap, toIndex and toRecord",
      code: `
        import { count, from } from "typesafeql";

        from(orders)
          .distinct((o) => [o.customer.country, o.month])
          .whereMax((o) => o.total, { per: (o) => o.month })
          .whereMin((o) => o.id, { per: (o) => [o.customer.country, o.month] })
          .groupBy((o) => ({ country: o.customer.country, month: o.month }))
          .agg({ n: count() })
          .select((o) => ({ country: o.country, n: o.n }))
          .select((o) => o.country)
          .toArray();

        from(orders).groupBy((o) => ({ month: o.month })).agg({ n: count() });
        from(orders).toMap((o) => o.id, (o) => o.customer?.country ?? null);
        from(orders).toIndex((o) => o.id, (o) => o.total);
        from(orders).toRecord((o) => o.status, (o) => o.id);
      `,
      errors: [
        path('"customer.country", "month"'),
        path('"total"'),
        path('"month"'),
        path('"id"'),
        path('["customer.country", "month"]'),
        path('{ country: "customer.country", month: "month" }'),
        path('{ country: "country", n: "n" }'),
        path('"country"'),
        path('"month"'),
        path('"id"'),
        path('"customer.country"'),
        path('"id"'),
        path('"total"'),
        path('"status"'),
        path('"id"'),
      ],
    },
    {
      name: "joins with path key selectors and options.select",
      code: `
        import { from, fullJoin } from "typesafeql";

        from(orders).join({ c: customers }, (o) => o.customerId, (c) => c.id);
        from(orders).leftJoin({ c: customers }, (o) => o.id, (c) => c.id);
        from(orders).joinMany({ c: customers }, (o) => [o.a, o.b], (c) => [c.x, c.y], { select: (c) => c.name });
        from(orders).semiJoin(customers, (o) => o.customer.id, (c) => c.id);
        fullJoin({ o: orders }, { c: customers }, (o) => o.customerId, (c) => c.id);
      `,
      errors: [
        joinKey('{ customerId: "id" }'),
        joinKey('"id"'),
        joinKey('{ a: "x", b: "y" }'),
        path('"name"'),
        joinKey('{ "customer.id": "id" }'),
        joinKey('{ customerId: "id" }'),
      ],
    },
    {
      name: "single-field join key objects with identical left and right paths",
      code: `
        import { from, fullJoin } from "typesafeql";

        from(orders).join({ c: customers }, { id: "id" });
        from(orders).leftJoin({ c: customers }, { "id": "id" });
        from(orders).joinMany({ c: customers }, { "meta.id": "meta.id" }, { select: (c) => c.name });
        from(orders).joinOne({ c: customers }, { id: "id" });
        from(orders).joinOneUnsafe({ c: customers }, { id: "id" });
        from(orders).semiJoin(customers, { id: "id" });
        from(orders).antiJoin(customers, { id: "id" });
        fullJoin({ a }, { b }, { id: "id" });
      `,
      errors: [
        sameJoinKey('"id"'),
        sameJoinKey('"id"'),
        sameJoinKey('"meta.id"'),
        path('"name"'),
        sameJoinKey('"id"'),
        sameJoinKey('"id"'),
        sameJoinKey('"id"'),
        sameJoinKey('"id"'),
        sameJoinKey('"id"'),
      ],
    },
    {
      name: "aliased imports, namespace imports and query variables",
      code: `
        import * as tsql from "typesafeql";
        import { sum as total } from "typesafeql";

        const q = tsql.from(orders);
        q.select((o) => o.id);
        q.agg({ rev: total((o) => o.total) });
      `,
      errors: [path('"id"'), path('"total"')],
    },
  ],
});
