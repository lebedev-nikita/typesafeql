/** Values that a dotted path does not traverse into. */
type Leaf =
  | string
  | number
  | bigint
  | boolean
  | symbol
  | null
  | undefined
  | Date
  | RegExp
  | readonly unknown[]
  | ReadonlyMap<unknown, unknown>
  | ReadonlySet<unknown>
  | ((...args: never[]) => unknown);

type Depth = [never, 0, 1, 2, 3, 4];

/** Dot-separated paths through nested plain objects, bounded in depth for recursive types. */
type NestedPath<T, D extends number = 4> = [D] extends [never]
  ? never
  : [T] extends [Leaf]
    ? never
    : [T] extends [object]
      ? {
          [K in keyof T & string]-?:
            | K
            | (string extends K
                ? never
                : [NonNullable<T[K]>] extends [Leaf]
                  ? never
                  : [NonNullable<T[K]>] extends [object]
                    ? `${K}.${NestedPath<NonNullable<T[K]>, Depth[D]>}`
                    : never);
        }[keyof T & string]
      : never;

/** A column name of `T`, or a dot-separated path through nested plain objects. */
export type Path<T> = [T] extends [Leaf] ? never : keyof T | NestedPath<T>;

/**
 * The value at path `P` in `T`. A literal key of `T` wins over path splitting; traversing through
 * a `null` or `undefined` intermediate produces `null`.
 */
export type PathValue<T, P extends PropertyKey> = P extends keyof T
  ? T[P]
  : P extends `${infer Head}.${infer Tail}`
    ? Head extends keyof T
      ? T[Head] extends infer V
        ? null extends V
          ? PathValue<NonNullable<V>, Tail> | null
          : undefined extends V
            ? PathValue<NonNullable<V>, Tail> | null
            : PathValue<V, Tail>
        : never
      : never
    : never;

/** The paths of `T` whose values are assignable to `Bound`. */
export type PathTo<T, Bound> = {
  [P in Path<T>]: PathValue<T, P> extends Bound ? P : never;
}[Path<T>];

/**
 * The rows a standalone required-key path applies to, such as `recordUnsafe`: every segment along
 * the path must be present and non-nullable, because an absent key throws at runtime.
 */
export type RequiredPathRow<P extends PropertyKey, V> = P extends `${infer Head}.${infer Tail}`
  ? { readonly [K in Head]: RequiredPathRow<Tail, V> }
  : { readonly [K in P]: V };

/**
 * The rows a standalone column or path selector applies to: any with the path holding `V` (or
 * missing/null along the way). A row type with none of the path's root key is still rejected as a
 * weak type.
 */
export type PathRow<P extends PropertyKey, V> = P extends `${infer Head}.${infer Tail}`
  ? { readonly [K in Head]?: PathRow<Tail, V> | null | undefined }
  : { readonly [K in P]?: V };

/** An object mapping output column names to paths of `Row`. */
export type PathMap<Row> = Readonly<Record<string, Path<Row>>>;

/** The object type produced by projecting each property of `M` to the value of its path in `Row`. */
export type Projected<Row, M extends PathMap<Row>> = {
  -readonly [K in keyof M]: PathValue<Row, M[K]>;
};

/** Reads a column name, a dotted path (null-safe on absent intermediates), or calls a selector. */
export function reader<Row>(key: PropertyKey | ((row: Row) => unknown)): (row: Row) => unknown {
  if (typeof key === "function") return key;
  if (typeof key !== "string" || !key.includes(".")) {
    return (row) => (row as Record<PropertyKey, unknown>)[key];
  }
  const segments = key.split(".");
  return (row) => {
    if (row != null && typeof row === "object" && key in row)
      return (row as Record<PropertyKey, unknown>)[key];
    let current: unknown = row;
    for (let i = 0; i < segments.length; i++) {
      if (current == null) return null;
      current = (current as Record<string, unknown>)[segments[i]!];
    }
    return current;
  };
}

/** Projects a row into a plain object whose properties come from the paths of `map`. */
export function projector<Row>(
  map: Readonly<Record<string, PropertyKey>>,
): (row: Row) => Record<string, unknown> {
  const entries = Object.entries(map).map(([name, path]) => [name, reader<Row>(path)] as const);
  return (row) => Object.fromEntries(entries.map(([name, read]) => [name, read(row)]));
}
