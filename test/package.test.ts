import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";

/** The package as `vp pack` builds it, in a directory of its own. */
const out = mkdtempSync(join(tmpdir(), "typesafeql-pack-"));
const root = join(import.meta.dirname, "..");

beforeAll(() => {
  execFileSync(join(root, "node_modules", ".bin", "vp"), ["pack", "--out-dir", out], {
    cwd: root,
    stdio: "pipe",
  });
}, 60_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe("the built package", () => {
  test("is not a thenable, so `await import()` gives the module itself", async () => {
    const module: Record<string, unknown> = await import(pathToFileURL(join(out, "index.js")).href);

    expect("then" in module).toBe(false);
    expect(typeof module["from"]).toBe("function");
  });

  test("exports exactly the public API", async () => {
    const module: Record<string, unknown> = await import(pathToFileURL(join(out, "index.js")).href);

    expect(Object.keys(module).sort()).toEqual([
      "aggregate",
      "array",
      "asc",
      "avg",
      "byKey",
      "concat",
      "count",
      "denseRank",
      "derive",
      "desc",
      "entries",
      "every",
      "filter",
      "filterNotNull",
      "first",
      "from",
      "fullJoin",
      "lag",
      "last",
      "lastValue",
      "lead",
      "max",
      "min",
      "rank",
      "recordUnsafe",
      "rowNumber",
      "some",
      "sum",
      "windowFunction",
    ]);
  });

  test("declares its types without `any`", () => {
    const declarations = readFileSync(join(out, "index.d.ts"), "utf8");
    const code = declarations.replaceAll(/\/\*[\s\S]*?\*\//g, "");

    expect(code).toContain("declare class Query");
    expect(code).not.toMatch(/\bany\b/);
  });
});

describe("the built lint plugin", () => {
  /** Runs the real oxlint over one source file with the built plugin and the given rules. */
  function lint(source: string, rules: Record<string, unknown>): string[] {
    const project = mkdtempSync(join(out, "lint-"));
    const config = join(project, ".oxlintrc.json");
    writeFileSync(
      config,
      JSON.stringify({
        plugins: [],
        categories: { correctness: "off" },
        jsPlugins: [join(out, "oxlint.js")],
        rules,
      }),
    );
    writeFileSync(join(project, "sample.ts"), source);
    let output: string;
    try {
      output = execFileSync(
        join(root, "node_modules", ".bin", "oxlint"),
        ["--config", config, "--format", "json", project],
        { encoding: "utf8", stdio: "pipe" },
      );
    } catch (error) {
      // oxlint exits with 1 when a rule set to "error" reports.
      output = (error as { stdout: string }).stdout;
    }
    const report = JSON.parse(output) as { diagnostics: { code?: string; message: string }[] };
    return report.diagnostics.map((diagnostic) => diagnostic.code ?? diagnostic.message);
  }

  test("exports the plugin and a recommended configuration that enables every rule", async () => {
    const module = (await import(pathToFileURL(join(out, "oxlint.js")).href)) as {
      default: { meta: { name: string }; rules: Record<string, unknown> };
      recommended: { jsPlugins: string[]; rules: Record<string, string> };
    };

    expect(module.default.meta.name).toBe("typesafeql");
    expect(module.recommended.jsPlugins).toEqual(["typesafeql/oxlint"]);
    expect(Object.keys(module.recommended.rules).sort()).toEqual(
      Object.keys(module.default.rules)
        .map((name) => `typesafeql/${name}`)
        .sort(),
    );
  });

  test("reports hand-written joins, totals and neighbours when oxlint runs it", async () => {
    const { recommended } = (await import(pathToFileURL(join(out, "oxlint.js")).href)) as {
      recommended: { rules: Record<string, string> };
    };
    const found = lint(
      `
        type Line = { productId: number; qty: number };
        type Product = { id: number; price: number };
        export function report(lines: Line[], products: Product[]) {
          const priced = lines.map((line) => ({
            ...line,
            product: products.find((product) => product.id === line.productId),
          }));
          const perProduct = new Map<number, number>();
          for (const line of lines)
            perProduct.set(line.productId, (perProduct.get(line.productId) ?? 0) + line.qty);
          const total = lines.reduce((sum, line) => sum + line.qty, 0);
          const big = lines.filter((line) => line.qty > 10).length;
          const most = Math.max(...lines.map((line) => line.qty));
          const steps = lines.map((line, index) =>
            lines[index - 1]?.productId === line.productId ? line.qty - lines[index - 1].qty : null,
          );
          return { priced, perProduct, total, big, most, steps };
        }
      `,
      recommended.rules,
    );

    expect(found.sort()).toEqual([
      "typesafeql(prefer-agg)",
      "typesafeql(prefer-group-by)",
      "typesafeql(prefer-join)",
      "typesafeql(prefer-window)",
    ]);
  });

  test("stays silent on code written with the library", () => {
    const found = lint(
      `
        import { count, from, sum } from "typesafeql";
        export const perCountry = (customers: { id: number; country: string }[], orders: { customerId: number; total: number }[]) =>
          from(orders)
            .join({ customer: customers }, { customerId: "id" })
            .groupBy({ country: "customer.country" })
            .agg({ orders: count(), revenue: sum("total") })
            .toArray();
      `,
      {
        "typesafeql/prefer-agg": "error",
        "typesafeql/prefer-group-by": "error",
        "typesafeql/prefer-join": "error",
        "typesafeql/prefer-path": "error",
        "typesafeql/prefer-window": "error",
      },
    );

    expect(found).toEqual([]);
  });

  test("reports trivial field-reading selectors in typesafeql queries", () => {
    const found = lint(
      `
        import { count, from, sum } from "typesafeql";
        export const perCountry = (customers: { id: number; country: string }[], orders: { customerId: number; total: number }[]) =>
          from(orders)
            .join({ customer: customers }, (order) => order.customerId, (customer) => customer.id)
            .groupBy((row) => ({ country: row.customer.country }))
            .agg({ orders: count(), revenue: sum((row) => row.total) })
            .toArray();
      `,
      { "typesafeql/prefer-path": "error" },
    );

    expect(found).toEqual([
      "typesafeql(prefer-path)",
      "typesafeql(prefer-path)",
      "typesafeql(prefer-path)",
    ]);
  });

  test("declares its types without depending on oxlint", () => {
    const declarations = readFileSync(join(out, "oxlint.d.ts"), "utf8");

    expect(declarations).toContain("recommended");
    expect(declarations).not.toMatch(/from ["'](@oxlint|oxlint|eslint)/);
  });
});
