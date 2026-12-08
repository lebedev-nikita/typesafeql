/** A value rows can be ordered by. */
export type Orderable = string | number | bigint | boolean | Date | null | undefined;

let parts: <Row>(order: Order<Row>) => [key: (row: Row) => Orderable, direction: 1 | -1];

/** A sort key with a direction; build one with {@link asc} or {@link desc}. */
export class Order<Row> {
  readonly #key: (row: Row) => Orderable;
  readonly #direction: 1 | -1;

  static {
    parts = (order) => [order.#key, order.#direction];
  }

  /** @internal Use {@link asc} or {@link desc}. */
  constructor(key: (row: Row) => Orderable, direction: 1 | -1) {
    this.#key = key;
    this.#direction = direction;
  }
}

/** The columns of `Row` that hold orderable values. */
export type OrderableKeys<Row> = {
  [K in keyof Row]-?: Row[K] extends Orderable ? K : never;
}[keyof Row];

/** A sort key: an {@link Order} from {@link asc} or {@link desc}, which write the direction out. */
export type OrderKey<Row> = Order<Row>;

/**
 * The rows a sort on the column applies to: any with the column orderable, or without it. A row
 * type with none of the columns is still rejected, as TypeScript rejects a weak type.
 */
export type OrderableColumn<K extends PropertyKey> = { readonly [P in K]?: Orderable };

/** Sort ascending by the key, a selector or a column name; `null` and `undefined` sort last. */
export function asc<Row>(key: (row: Row) => Orderable): Order<Row>;
export function asc<const K extends PropertyKey>(column: K): Order<OrderableColumn<K>>;
export function asc(key: PropertyKey | ((row: never) => Orderable)): Order<never> {
  return new Order(selector(key), 1);
}

/** Sort descending by the key, a selector or a column name; `null` and `undefined` still sort last. */
export function desc<Row>(key: (row: Row) => Orderable): Order<Row>;
export function desc<const K extends PropertyKey>(column: K): Order<OrderableColumn<K>>;
export function desc(key: PropertyKey | ((row: never) => Orderable)): Order<never> {
  return new Order(selector(key), -1);
}

function selector(key: PropertyKey | ((row: never) => Orderable)): (row: never) => Orderable {
  return typeof key === "function"
    ? key
    : (row: Record<PropertyKey, Orderable>) => row[key as keyof typeof row];
}

/** Compares rows by the keys in turn; 0 when every key is equal. */
export function comparator<Row>(keys: readonly OrderKey<Row>[]): (a: Row, b: Row) => number {
  const orders = keys.map((key: unknown) => {
    if (key instanceof Order) return parts(key as Order<Row>);
    if (typeof key === "function")
      throw new TypeError(
        "Sort by asc(selector) or desc(selector): a bare selector has no direction",
      );
    throw new TypeError(
      `Sort by asc(${JSON.stringify(key)}) or desc(${JSON.stringify(key)}): a bare column name has no direction`,
    );
  });
  return (a, b) => {
    for (const [key, direction] of orders) {
      const x = key(a);
      const y = key(b);
      // Absent values go last whatever the direction.
      if (x == null || y == null) {
        if ((x == null) !== (y == null)) return x == null ? 1 : -1;
        continue;
      }
      const order = compare(x, y);
      if (order !== 0) return order * direction;
    }
    return 0;
  };
}

/** An orderable value other than `null` and `undefined`. */
export type Present = NonNullable<Orderable>;

/** Values of different types order by type, so that every pair of keys compares consistently. */
const rank = (value: Present): number =>
  typeof value === "boolean"
    ? 0
    : typeof value === "number" || typeof value === "bigint"
      ? 1
      : typeof value === "string"
        ? 2
        : 3;

/** Orders two present keys: by type first, then within the type. */
export function compare(x: Present, y: Present): number {
  const byType = rank(x) - rank(y);
  if (byType !== 0) return byType;
  if (x instanceof Date && y instanceof Date) return compareNumbers(x.getTime(), y.getTime());
  return compareNumbers(x, y);
}

/** `<` with NaN after every other value instead of unordered. */
function compareNumbers<T extends Present>(x: T, y: T): number {
  if (x < y) return -1;
  if (y < x) return 1;
  const xNaN = Number.isNaN(x);
  return xNaN === Number.isNaN(y) ? 0 : xNaN ? 1 : -1;
}
