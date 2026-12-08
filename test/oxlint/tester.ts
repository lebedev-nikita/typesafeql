import type { Rule } from "@oxlint/plugins";
import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vite-plus/test";

import plugin from "../../src/oxlint/index.ts";

RuleTester.describe = describe;
RuleTester.it = it;

/** Runs a rule over TypeScript sources, as oxlint does. */
export const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

/** A rule of the plugin as shipped; the plugin types its rules without depending on oxlint. */
export const rule = (name: keyof typeof plugin.rules): Rule => plugin.rules[name] as Rule;
