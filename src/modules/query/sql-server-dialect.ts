import type { Dialect, Stored } from "./dialect";
import type { Operator, RowExpression } from "./formula";

/** SQL Server's decimals hold 38 digits. A calculation that could need more is silently rounded. */
const MOST_DIGITS = 38;
/**
 * Every exact total gets this many decimals, which leaves 28 digits before the point. They must all have the
 * same, because 1.00 - 0.0001 is 1.00 to SQL Server when both can hold 38 digits.
 */
const MOST_DECIMALS = 10;
const TOTAL: Size = { whole: MOST_DIGITS - MOST_DECIMALS, decimals: MOST_DECIMALS };

type Size = { whole: number; decimals: number };

const sizeOf = (storage: string | undefined): Size | undefined => {
  const [, digits, decimals] = /^decimal\((\d+),(\d+)\)$/.exec(storage ?? "") ?? [];
  return digits ? { whole: Number(digits) - Number(decimals), decimals: Number(decimals) } : undefined;
};
const literalSize = (text: string): Size => {
  const [whole = "", decimals = ""] = text.replace("-", "").split(".");
  return { whole: whole.length, decimals: decimals.length };
};
const fits = ({ whole, decimals }: Size) => whole + decimals <= MOST_DIGITS;
const fitsTotal = ({ whole, decimals }: Size) => whole <= TOTAL.whole && decimals <= TOTAL.decimals;
const decimal = (value: string, { whole, decimals }: Size) => `cast(${value} as decimal(${whole + decimals}, ${decimals}))`;
const float = (value: string) => `cast(${value} as float)`;

/** The digits a calculation can need, or undefined when it can't be exact. */
function exactSize(node: RowExpression, stored: (table: string, column: string) => Stored | undefined): Size | undefined {
  if (node.kind === "number") return literalSize(node.value);
  if (node.kind === "column") return sizeOf(stored(node.table, node.column)?.storage);
  if (node.kind === "negate") return exactSize(node.value, stored);
  const [left, right] = [exactSize(node.left, stored), exactSize(node.right, stored)];
  if (!left || !right || node.op === "/") return undefined;
  const size = node.op === "*"
    ? { whole: left.whole + right.whole + 1, decimals: left.decimals + right.decimals }
    : { whole: Math.max(left.whole, right.whole) + 1, decimals: Math.max(left.decimals, right.decimals) };
  return fits(size) ? size : undefined;
}

/** Dividing decimals can keep as few as 6 decimals, and dividing whole numbers none, so both go through float. */
const divide = (left: string, right: string) => `(${float(left)} / nullif(${float(right)}, 0))`;

const inColumnOrder = "collate database_default";
/** Days since a Monday, whatever the server calls the first day of the week. */
const sinceMonday = (date: string) => `datediff(day, '00010101', ${date}) % 7`;
const asText = (value: string) => `cast(${value} as nvarchar(50)) ${inColumnOrder}`;
function asNumberText(value: string, storage: string | undefined) {
  const size = sizeOf(storage);
  return size ? asText(decimal(value, size)) : `convert(nvarchar(50), ${value}, 3) ${inColumnOrder}`;
}

export const sqlServerDialect: Dialect = {
  // The server takes 2,100, and the driver needs a few.
  mostValues: 2_000,
  quote: (name) => `[${name.replaceAll("]", "]]")}]`,
  parameter: (position, type, value) => {
    const name = `@p${position}`;
    if (type === "date") return `convert(date, ${name}, 23)`;
    return type === "number" ? decimal(name, literalSize(value)) : name;
  },
  text: (value, { type, storage }) => {
    if (type === "boolean") return `case ${value} when 1 then N'true' when 0 then N'false' end ${inColumnOrder}`;
    // Without style 3, two numbers that are almost equal would get the same text.
    if (type === "number") return asNumberText(value, storage);
    if (type === "text") return `${storage === "char" ? `rtrim(${value})` : value} ${inColumnOrder}`;
    if (storage === "binary") return `convert(nvarchar(max), cast(${value} as varbinary(max)), 1) ${inColumnOrder}`;
    return `cast(${value} as nvarchar(max)) ${inColumnOrder}`;
  },
  datePart: (grain, value, { storage }) => {
    // A time with its own time zone is shown in UTC, as everywhere in the app.
    const date = `cast(${storage === "datetimeoffset" ? `switchoffset(${value}, 0)` : value} as date)`;
    const day = (sql: string) => `convert(nvarchar(10), ${sql}, 23) ${inColumnOrder}`;
    switch (grain) {
      case "year":
        return day(`datefromparts(year(${date}), 1, 1)`);
      case "quarter":
        return day(`datefromparts(year(${date}), datepart(quarter, ${date}) * 3 - 2, 1)`);
      case "month":
        return day(`datefromparts(year(${date}), month(${date}), 1)`);
      case "week":
        return day(`dateadd(day, -(${sinceMonday(date)}), ${date})`);
      case "day":
        return day(date);
      case "weekday":
        return asText(`${sinceMonday(date)} + 1`);
      case "month_name":
        return asText(`month(${date})`);
    }
  },
  sortable: float,
  dayAfter: (date) => `dateadd(day, 1, ${date})`,
  contains: (value, column, text, bind) =>
    `lower(${sqlServerDialect.text(value, column)}) like lower(${bind(`%${text.replace(/[\\%_[]/g, "\\$&")}%`)}) escape N'\\'`,
  always: "1 = 1",
  never: "1 = 0",
  isNotTrue: (condition) => `case when ${condition} then 1 else 0 end = 0`,
  aggregation: (fn, argument, stored) => {
    const counted = (fn === "count" || fn === "count_distinct") && argument.kind === "column";
    const size = exactSize(argument, stored);
    const exact = size !== undefined && size.decimals <= MOST_DECIMALS;
    return {
      number: (literal) => (exact ? decimal(literal, literalSize(literal)) : `${literal}e0`),
      // Whole numbers become decimals too: the sum of an int column stops working at two billion.
      column: (value, { storage }) => {
        const own = sizeOf(storage);
        return counted ? value : exact && own ? decimal(value, own) : float(value);
      },
      binary: (op, left, right) => (op === "/" ? divide(left, right) : `(${left} ${op} ${right})`),
      total: (value) => {
        if (fn === "count") return `count_big(${value})`;
        if (fn === "count_distinct") return `count_big(distinct ${value})`;
        // AVG itself would round to 6 decimals.
        if (fn === "avg") return `(${float(`sum(${value})`)} / nullif(count_big(${value}), 0))`;
        return exact ? decimal(`${fn}(${value})`, TOTAL) : `${fn}(${value})`;
      },
    };
  },
  countRows: "count_big(*)",
  noTotal: "cast(null as decimal(1, 0))",
  number: (literal) => (fitsTotal(literalSize(literal)) ? decimal(literal, literalSize(literal)) : `${literal}e0`),
  binary: (op: Operator, left, right) => {
    if (op === "/") return divide(left, right);
    return op === "*" ? `(${float(left)} * ${float(right)})` : `(${left} ${op} ${right})`;
  },
  float,
  groupBy: (columns) => columns.join(", "),
  label: (dimension) => `min(${dimension} collate Latin1_General_100_BIN2) over (partition by ${dimension}) ${inColumnOrder} as ${dimension}`,
  order: (value, direction) => `case when ${value} is null then 1 else 0 end, ${value}${direction ? ` ${direction}` : ""}`,
  first: (count, columns, rest, order = []) =>
    order.length
      ? `select top (${count}) *\nfrom (select ${columns}\n${rest}) answer\norder by ${order.join(", ")}`
      : `select top (${count}) ${columns}\n${rest}`,
};
