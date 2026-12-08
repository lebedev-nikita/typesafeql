// The README is the source of its samples: every ```ts block of it is type-checked against the
// library with this repository's compiler options, then run, and every `console.log(value)` in it
// must print the value written in the comment under it (or after it on the same line).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInThisContext } from "node:vm";

import { afterAll, describe, expect, test, vi } from "vite-plus/test";

const root = join(import.meta.dirname, "..");
const out = mkdtempSync(join(tmpdir(), "typesafeql-readme-"));

afterAll(() => rmSync(out, { recursive: true, force: true }));

/** A ```ts block: its first code line in the README, and whether later blocks build on it. */
type Block = { readonly line: number; readonly code: string; readonly setup: boolean };

/** The ```ts blocks of a Markdown document; the info string `ts setup` marks a setup block. */
function tsBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let open: { line: number; info: string; lines: string[] } | null = null;
  for (const [i, text] of markdown.split("\n").entries()) {
    if (open === null) {
      const fence = /^```(\S*)\s*(.*)$/.exec(text);
      if (fence) open = { line: i + 2, info: `${fence[1]} ${fence[2]}`.trim(), lines: [] };
    } else if (/^```\s*$/.test(text)) {
      const [lang, ...flags] = open.info.split(/\s+/);
      if (lang === "ts")
        blocks.push({
          line: open.line,
          code: open.lines.join("\n"),
          setup: flags.includes("setup"),
        });
      open = null;
    } else open.lines.push(text);
  }
  return blocks;
}

/** One block as a module: every setup block before it, then the block itself. */
type Sample = { readonly block: Block; readonly file: string; readonly parts: readonly Block[] };

const blocks = tsBlocks(readFileSync(join(root, "README.md"), "utf8"));
const library = JSON.stringify(join(root, "src", "index.ts"));
const samples: Sample[] = blocks
  .filter((block) => !block.setup)
  .map((block) => {
    const parts = [...blocks.filter((b) => b.setup && b.line < block.line), block];
    const file = join(out, `readme-${block.line}.ts`);
    const code = parts.map((part) => part.code).join("\n");
    writeFileSync(file, code.replaceAll(/(?<=from )"typesafeql"/g, library));
    return { block, file, parts };
  });

/** The README position of a line of a sample's module, 1-based. */
function readmeLine({ parts }: Sample, line: number): number {
  let first = 1;
  for (const part of parts) {
    const length = part.code.split("\n").length;
    if (line < first + length) return part.line + line - first;
    first += length;
  }
  return parts.at(-1)!.line;
}

/**
 * The values the comments of a block show for its `console.log` calls, in order: the comment
 * after the `);` that ends the call, or the comment lines right under it.
 */
function shownValues({ line, code }: Block): unknown[] {
  const lines = code.split("\n");
  const values: unknown[] = [];
  lines.forEach((text, i) => {
    if (!text.includes("console.log(")) return;
    let end = i;
    while (end < lines.length - 1 && !/\);\s*(\/\/.*)?$/.test(lines[end]!)) end++;
    const trailing = /\);\s*\/\/(.*)$/.exec(lines[end]!)?.[1];
    const comment = [];
    if (trailing !== undefined) comment.push(trailing);
    else
      for (let j = end + 1; j < lines.length && /^\s*\/\//.test(lines[j]!); j++)
        comment.push(lines[j]!.replace(/^\s*\/\/ ?/, ""));
    if (comment.length === 0)
      throw new Error(`README.md:${line + i}: console.log without the output shown under it`);
    values.push(evaluate(comment.join("\n")));
  });
  return values;
}

/** The value of a JavaScript expression written in the README. */
function evaluate(expression: string): unknown {
  return runInThisContext(`(${expression})`);
}

describe("README.md", () => {
  test("has TypeScript samples", () => {
    expect(samples.length).toBeGreaterThan(0);
  });

  test("every sample type-checks against the library", () => {
    writeFileSync(
      join(out, "tsconfig.json"),
      JSON.stringify({
        extends: join(root, "tsconfig.json"),
        compilerOptions: { types: ["node"], typeRoots: [join(root, "node_modules", "@types")] },
        include: ["*.ts"],
      }),
    );
    let diagnostics = "";
    try {
      execFileSync(join(root, "node_modules", ".bin", "tsc"), ["-p", out, "--pretty", "false"], {
        stdio: "pipe",
      });
    } catch (error) {
      diagnostics = String((error as { stdout: Buffer }).stdout);
    }
    const inReadme = diagnostics.replaceAll(
      /^.*readme-(\d+)\.ts\((\d+),(\d+)\)/gm,
      (_, block: string, line: string, column: string) => {
        const sample = samples.find((s) => s.block.line === Number(block))!;
        return `README.md(${readmeLine(sample, Number(line))},${column})`;
      },
    );
    // A setup block is part of every later sample, so its errors come once per sample.
    expect([...new Set(inReadme.split("\n"))].join("\n").trim()).toBe("");
  });

  for (const sample of samples)
    test(`the sample at line ${sample.block.line} prints what it shows`, async () => {
      const expected = shownValues(sample.block);
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        await import(pathToFileURL(sample.file).href);
        expect(log.mock.calls).toStrictEqual(expected.map((value) => [value]));
      } finally {
        log.mockRestore();
      }
    });
});
