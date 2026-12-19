import type { column } from "./brand.ts";
import type { Path, PathValue } from "./path.ts";

/** Flattens an intersection into one object type, so hovers show plain columns. */
export type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** The columns of `A` and `B`, those of `B` winning, as `{ ...a, ...b }` gives them. */
export type Merge<A, B> = Simplify<Omit<A, keyof B> & B>;

/** Named sources: one alias mapped to an iterable. */
export type Sources = Readonly<Record<string, Iterable<unknown>>>;

/** The element type of an iterable, or of the iterable a function returns. */
export type ElementOf<X> =
  X extends Iterable<infer U> ? U : X extends (...args: never[]) => Iterable<infer U> ? U : never;

/** One row of named sources: each alias holds an element of its source. */
export type Joined<S> = { [A in keyof S]: ElementOf<S[A]> };

/** The one column of a join, named by the alias of `S`, holding `V`. */
export type Aliased<S, V> = { [A in keyof S]: V };

/** Every column may be `null`, as the unmatched side of an outer join. */
export type Nullable<T> = { [K in keyof T]: T[K] | null };

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;

/** A type error whose message is the name of the property it demands. */
type CompileError<Message extends string> = { readonly [M in Message]: never };

/** Rejects a sources object unless it has exactly one alias. */
export type OneAlias<S> = [keyof S] extends [never]
  ? CompileError<"a sources object needs exactly one alias">
  : true extends IsUnion<keyof S>
    ? CompileError<"a sources object needs exactly one alias">
    : unknown;

/** A record with keys of type `K`; a finite union of keys need not all be present. */
export type RecordOf<K extends PropertyKey, V> = string extends K
  ? Record<K, V>
  : number extends K
    ? Record<K, V>
    : symbol extends K
      ? Record<K, V>
      : { [P in K]?: V };

/**
 * Whether join keys of types `K` and `R` can match: one is assignable to the other, in either
 * direction, so a column of a literal union joins a `string` column while `string` and `number` do
 * not. Composite keys (tuples) compare part by part.
 */
type Comparable<K, R> = [K] extends [R]
  ? true
  : [R] extends [K]
    ? true
    : [K, R] extends [readonly [infer K0, ...infer KRest], readonly [infer R0, ...infer RRest]]
      ? Comparable<K0, R0> extends true
        ? Comparable<KRest, RRest>
        : false
      : false;

/** The key selector of the other side of a join, rejected when its key cannot match `K`. */
export type OtherKey<U, K, R> = ((other: U) => R) &
  (Comparable<K, R> extends true
    ? unknown
    : CompileError<"the join keys of the two sides have different types">);

/** The columns or dotted paths of `R` whose values can match a value of type `V`. */
type MatchingColumn<V, R> = {
  [C in Path<R>]: Comparable<V, PathValue<R, C>> extends true ? C : never;
}[Path<R>];

/**
 * Join keys given by column names or dotted paths: a path both rows have, or pairs
 * `{ left: right }` of a path of `L` and one of `R`, the two of each pair of comparable types.
 */
export type KeyColumns<L, R> =
  | {
      [C in Path<L> & Path<R>]: Comparable<PathValue<L, C>, PathValue<R, C>> extends true
        ? C
        : never;
    }[Path<L> & Path<R>]
  | { readonly [C in Path<L>]?: MatchingColumn<PathValue<L, C>, R> };

/**
 * The aliases of `S` that are known columns of `Row`. An index signature on either side, as while
 * `S` is still being inferred around a lateral function, makes none known.
 */
type Taken<S, Row> = string extends keyof Row | keyof S ? never : keyof S & keyof Row & string;

/** Rejects an alias that is already a column of the row it would be added to. */
export type NewAlias<S, Row> = [Taken<S, Row>] extends [never]
  ? unknown
  : CompileError<`the alias "${Taken<S, Row>}" is already a column of the row`>;

/** Rows of a full join: both sides, or one side with `null` in place of the other. */
export type Outer<S> =
  | Joined<S>
  | { [A in keyof S]: Simplify<{ [B in keyof S]: B extends A ? null : ElementOf<S[B]> }> }[keyof S];

/** Rejects two sources objects that share an alias. */
export type DistinctAliases<A, B> = [keyof A & keyof B] extends [never]
  ? unknown
  : CompileError<"the two sides of a full join need different aliases">;

/** Rejects a bare aggregate or window function, or an empty object, where columns are expected. */
export type SomeColumns<Out> = [keyof Out] extends [never]
  ? CompileError<"pass an object with one column per aggregate or window function">
  : typeof column extends keyof Out
    ? CompileError<"pass an object with one column per aggregate or window function">
    : unknown;

/**
 * Rejects a join predicate that declares fewer than two parameters. It cannot look at both rows,
 * and is most often the first of two key selectors whose second one is missing; taken for a
 * predicate, it would accept every pair of rows.
 */
export type BothRows<F> = F extends (...rows: infer P) => unknown
  ? P["length"] extends 0 | 1
    ? CompileError<"a join predicate takes both rows; pass two key selectors to join by key">
    : unknown
  : unknown;
