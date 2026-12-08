/**
 * A key only the classes whose instances are columns carry (aggregates, window functions). It
 * exists for the type checker alone, to tell such an instance from an object of columns.
 */
export declare const column: unique symbol;
