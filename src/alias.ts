/** The alias and the source of a sources object, which must have exactly one alias. */
export function single<T>(sources: Readonly<Record<string, T>>): [alias: string, source: T] {
  const named = Object.entries(sources);
  if (named.length !== 1)
    throw new TypeError(
      `A sources object needs exactly one alias, got ${named.length}: { ${named.map(([alias]) => alias).join(", ")} }`,
    );
  return named[0]!;
}

/** The row with one more column, the alias; throws if the row already has that column. */
export function withColumn(row: unknown, alias: string, value: unknown): object {
  assertColumnar(row);
  if (Object.hasOwn(row, alias))
    throw new TypeError(`The alias "${alias}" is already a column of the row`);
  return { ...row, [alias]: value };
}

/** The row with the columns added, replacing columns of the same names. */
export function withColumns(row: unknown, columns: object): object {
  assertColumnar(row);
  return { ...row, ...columns };
}

/**
 * Throws unless the row can take columns: an object, and not an array, whose elements would turn
 * into columns named `0`, `1`, ….
 */
function assertColumnar(row: unknown): asserts row is object {
  if (typeof row === "object" && row !== null && !Array.isArray(row)) return;
  const got = row === null ? "null" : Array.isArray(row) ? "an array" : typeof row;
  throw new TypeError(
    `Only object rows can take columns, got ${got}; name the source with from({ alias: source })`,
  );
}
