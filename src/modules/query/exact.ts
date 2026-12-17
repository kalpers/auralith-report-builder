import type { Stored } from "./dialect";
import type { RowExpression } from "./formula";

/**
 * Some databases round silently when a calculation needs more digits than a decimal holds. This works out
 * beforehand how many it can need, so that only calculations that fit use decimals.
 */
export type Size = { whole: number; decimals: number };

const MOST_DIGITS = 38;
/**
 * Every exact total gets this many decimals, which leaves 28 digits before the point. They must all have the
 * same, because in SQL Server 1.00 - 0.0001 is 1.00 when both can hold 38 digits.
 */
export const TOTAL: Size = { whole: 28, decimals: 10 };

/** Catalogs describe an exact number as decimal(digits,decimals), whatever its type is called. */
export const sizeOf = (storage: string | undefined): Size | undefined => {
  const [, digits, decimals] = /^decimal\((\d+),(\d+)\)$/.exec(storage ?? "") ?? [];
  return digits ? { whole: Number(digits) - Number(decimals), decimals: Number(decimals) } : undefined;
};

export const literalSize = (text: string): Size => {
  const [whole = "", decimals = ""] = text.replace("-", "").split(".");
  return { whole: whole.length, decimals: decimals.length };
};

export const fitsTotal = ({ whole, decimals }: Size) => whole <= TOTAL.whole && decimals <= TOTAL.decimals;

/**
 * The digits a calculation on one row can need, or undefined when it can't be exact, or not once it is
 * added up. `productDecimals` says how many decimals the database keeps when it multiplies.
 */
export function exactSize(
  argument: RowExpression,
  stored: (table: string, column: string) => Stored | undefined,
  productDecimals: (left: number, right: number) => number = (left, right) => left + right,
): Size | undefined {
  const size = (node: RowExpression): Size | undefined => {
    if (node.kind === "number") return literalSize(node.value);
    if (node.kind === "column") return sizeOf(stored(node.table, node.column)?.storage);
    if (node.kind === "negate") return size(node.value);
    const [left, right] = [size(node.left), size(node.right)];
    if (!left || !right || node.op === "/") return undefined;
    const decimals = node.op === "*" ? left.decimals + right.decimals : Math.max(left.decimals, right.decimals);
    const whole = (node.op === "*" ? left.whole + right.whole : Math.max(left.whole, right.whole)) + 1;
    if (node.op === "*" && productDecimals(left.decimals, right.decimals) < decimals) return undefined;
    return whole + decimals <= MOST_DIGITS ? { whole, decimals } : undefined;
  };
  const found = size(argument);
  return found && found.decimals <= TOTAL.decimals ? found : undefined;
}
