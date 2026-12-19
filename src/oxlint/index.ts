import { preferAgg } from "./prefer-agg.ts";
import { preferGroupBy } from "./prefer-group-by.ts";
import { preferJoin } from "./prefer-join.ts";
import { preferPath } from "./prefer-path.ts";
import { preferWindow } from "./prefer-window.ts";

type RuleName = "prefer-agg" | "prefer-group-by" | "prefer-join" | "prefer-path" | "prefer-window";

/**
 * The shape oxlint and ESLint expect of a plugin, spelled out so that the declarations of this
 * module depend on neither.
 */
export type LintPlugin = {
  readonly meta: { readonly name: string };
  readonly rules: Readonly<Record<RuleName, object>>;
};

/**
 * Lint rules that find code TypesafeQL should replace: joins, grouped totals, several totals and
 * neighbouring rows written by hand. An oxlint JS plugin, also usable from ESLint 9; it has no
 * type information, so the rules go by the shape of the code alone.
 */
const plugin: LintPlugin = {
  meta: { name: "typesafeql" },
  rules: {
    "prefer-agg": preferAgg,
    "prefer-group-by": preferGroupBy,
    "prefer-join": preferJoin,
    "prefer-path": preferPath,
    "prefer-window": preferWindow,
  },
};

export default plugin;

/**
 * A configuration that loads the plugin and turns every rule on as a warning: spread it into the
 * `lint` block of a Vite+ config, or pass it to `extends` in `oxlint.config.ts`.
 */
export const recommended = {
  jsPlugins: ["typesafeql/oxlint"],
  rules: {
    "typesafeql/prefer-agg": "warn",
    "typesafeql/prefer-group-by": "warn",
    "typesafeql/prefer-join": "warn",
    "typesafeql/prefer-path": "warn",
    "typesafeql/prefer-window": "warn",
  },
} satisfies {
  readonly jsPlugins: readonly string[];
  readonly rules: Readonly<Record<`typesafeql/${RuleName}`, "warn" | "error">>;
};
