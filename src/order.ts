/** A value rows can be ordered by. */
export type Orderable = string | number | bigint | boolean | Date | null | undefined;

let parts: <Row>(order: Order<Row>) => [key: (row: Row) => Orderable, direction: 1 | -1];

/** A sort key with a direction; build one with {@link desc}. */
export class Order<Row> {
  readonly #key: (row: Row) => Orderable;
  readonly #direction: 1 | -1;

  static {
    parts = (order) => [order.#key, order.#direction];
  }

  /** @internal Use {@link desc}. */
  constructor(key: (row: Row) => Orderable, direction: 1 | -1) {
    this.#key = key;
    this.#direction = direction;
  }
}

/** A sort key: a selector, ascending, or an {@link Order} from {@link desc}. */
export type OrderKey<Row> = ((row: Row) => Orderable) | Order<Row>;

/** Sort descending by the key; `null` and `undefined` still sort last. */
export function desc<Row>(key: (row: Row) => Orderable): Order<Row> {
  return new Order(key, -1);
}

/** Compares rows by the keys in turn; 0 when every key is equal. */
export function comparator<Row>(keys: readonly OrderKey<Row>[]): (a: Row, b: Row) => number {
  const orders = keys.map((key) => (key instanceof Order ? parts(key) : ([key, 1] as const)));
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
