/**
 * A map from keys compared structurally, the rule for join keys, group keys, partitions and
 * `distinct`:
 *
 * - primitives compare by SameValueZero (`NaN` equals `NaN`, `0` equals `-0`) and never equal a
 *   value of another type: `1`, `"1"` and `1n` are three keys, as are `null`, `undefined` and
 *   `"null"`;
 * - arrays compare element by element and plain objects property by property, in any property
 *   order, both recursively; a property set to `undefined` differs from a missing one;
 * - dates compare by time;
 * - every other object, and every symbol, compares by identity.
 *
 * Keys must not contain cycles.
 */
export class KeyMap<V> {
  /** Primitives and objects compared by identity, as `Map` compares them. */
  readonly #direct = new Map<unknown, V>();
  /** Arrays, plain objects and dates, under their encoding. */
  readonly #encoded = new Map<string, V>();
  /** Numbers for the objects and symbols compared by identity inside encoded keys. */
  readonly #identities = new Map<unknown, number>();

  get(key: unknown): V | undefined {
    return isStructural(key) ? this.#encoded.get(this.#encode(key)) : this.#direct.get(key);
  }

  set(key: unknown, value: V): void {
    if (isStructural(key)) this.#encoded.set(this.#encode(key), value);
    else this.#direct.set(key, value);
  }

  has(key: unknown): boolean {
    return isStructural(key) ? this.#encoded.has(this.#encode(key)) : this.#direct.has(key);
  }

  /** An injective encoding: every token is self-delimiting, so no two keys share one. */
  #encode(key: unknown): string {
    if (key === null) return "l";
    if (typeof key === "object") return this.#encodeObject(key);
    const primitive = primitives[typeof key];
    return primitive === undefined ? `#${this.#identity(key)}` : primitive(key);
  }

  #encodeObject(key: object): string {
    if (key instanceof Date) return `d${key.getTime()}`;
    if (Array.isArray(key)) {
      let encoded = "[";
      // By index, so that a hole encodes as the `undefined` it reads as.
      for (let i = 0; i < key.length; i++) encoded += `${this.#encode(key[i])},`;
      return `${encoded}]`;
    }
    if (!isPlainObject(key)) return `#${this.#identity(key)}`;
    const record = key as Record<string, unknown>;
    const names = Object.keys(record);
    if (names.length > 1) names.sort();
    let encoded = "{";
    for (const name of names) encoded += `${text(name)}${this.#encode(record[name])},`;
    return `${encoded}}`;
  }

  #identity(key: unknown): number {
    let id = this.#identities.get(key);
    if (id === undefined) this.#identities.set(key, (id = this.#identities.size));
    return id;
  }
}

/** Encodings of the primitives that compare by value, by `typeof`. */
const primitives: Partial<Record<string, (key: unknown) => string>> = {
  string: (key) => text(key as string),
  number: (key) => `n${key === 0 ? 0 : (key as number)}`,
  bigint: (key) => `b${key as bigint}`,
  boolean: (key) => (key ? "t" : "f"),
  undefined: () => "u",
};

/** A string under its length, so that it needs no escaping to stay self-delimiting. */
const text = (value: string): string => `s${value.length}:${value}`;

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isStructural(key: unknown): key is object {
  return (
    typeof key === "object" &&
    key !== null &&
    (Array.isArray(key) || key instanceof Date || isPlainObject(key))
  );
}

/**
 * A read-only index from `Query.toIndex`: values looked up by keys compared structurally, as join
 * keys are, so that a composite key `[a, b]` needs no string glued from its parts.
 */
export class Index<K, V> {
  readonly #entries = new KeyMap<V>();
  #size = 0;

  /** @internal Use `Query.toIndex`. */
  constructor(entries: Iterable<readonly [K, V]>) {
    for (const [key, value] of entries) {
      if (!this.#entries.has(key)) this.#size++;
      this.#entries.set(key, value);
    }
  }

  /** The value of the key, or `null` when no row had it. */
  get(key: K): V | null {
    return this.#entries.has(key) ? (this.#entries.get(key) as V) : null;
  }

  /** Whether some row had the key. */
  has(key: K): boolean {
    return this.#entries.has(key);
  }

  /** The number of distinct keys. */
  get size(): number {
    return this.#size;
  }
}
