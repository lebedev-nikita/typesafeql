import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    // Installed skills are checked against their lock by content, so formatting them marks them modified.
    ignorePatterns: ["dist/**", ".agents/skills/**", "skills-lock.json", "skills-npm-lock.json"],
  },
  lint: {
    ignorePatterns: ["dist/**"],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
  pack: {
    entry: { index: "src/index.ts", oxlint: "src/oxlint/index.ts" },
    format: ["esm"],
    platform: "neutral",
    target: "es2022",
    dts: true,
  },
});
