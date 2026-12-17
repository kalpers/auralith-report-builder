import type { Dialect } from "./dialect";
import { exactSize, fitsTotal, literalSize, sizeOf, TOTAL, type Size } from "./exact";

/** Written from Snowflake's documentation, and not yet tried on a real account. See the README. */

const number = (value: string, { whole, decimals }: Size) => `cast(${value} as number(${whole + decimals}, ${decimals}))`;
const float = (value: string) => `cast(${value} as float)`;
const literal = (text: string) => (fitsTotal(literalSize(text)) ? number(text, literalSize(text)) : float(`'${text}'`));
/** Dividing keeps as few as 6 decimals, so it goes through float. */
const divide = (left: string, right: string) => `(${float(left)} / nullif(${float(right)}, 0))`;
/** Multiplying keeps 12 decimals, unless one side has more. */
const productDecimals = (left: number, right: number) => Math.min(left + right, Math.max(left, right, 12));
/** A column can have its own rules for what is equal. Without them, lists, filters and totals agree. */
const plainText = (value: string, storage: string | undefined) => (storage === "collated" ? `collate(${value}, 'utf8')` : value);

export const snowflakeDialect: Dialect = {
  mostValues: 10_000,
  quote: (name) => `"${name.replaceAll('"', '""')}"`,
  // Values go in the order of the question marks, so each must be used once, in order.
  parameter: (_position, type, value) => {
    if (type === "date") return "to_date(?, 'YYYY-MM-DD')";
    return type === "number" ? number("?", literalSize(value)) : "?";
  },
  text: (value, { type, storage }) => {
    if (type === "text") return plainText(value, storage);
    // TM keeps every digit of a float. The usual format shows a small one as 0.
    return type === "number" && !sizeOf(storage) ? `to_char(${value}, 'TM')` : `to_varchar(${value})`;
  },
  datePart: (grain, value, { storage }) => {
    // A time with its own time zone is shown in UTC, as everywhere in the app.
    const date = `cast(${storage === "zoned" ? `convert_timezone('UTC', ${value})` : value} as date)`;
    const day = (sql: string) => `to_char(${sql}, 'YYYY-MM-DD')`;
    switch (grain) {
      case "day":
        return day(date);
      case "week":
        // date_trunc follows a setting of the account for the first day of the week.
        return day(`dateadd(day, 1 - dayofweekiso(${date}), ${date})`);
      case "weekday":
        return `to_varchar(dayofweekiso(${date}))`;
      case "month_name":
        return `to_varchar(month(${date}))`;
      default:
        return day(`date_trunc('${grain}', ${date})`);
    }
  },
  sortable: float,
  dayAfter: (date) => `dateadd(day, 1, ${date})`,
  contains: (value, column, text, bind) => `contains(lower(${snowflakeDialect.text(value, column)}), lower(${bind(text)}))`,
  always: "true",
  never: "false",
  isNotTrue: (condition) => `not coalesce(${condition}, false)`,
  aggregation: (fn, argument, stored) => {
    const counted = (fn === "count" || fn === "count_distinct") && argument.kind === "column";
    const exact = exactSize(argument, stored, productDecimals) !== undefined;
    return {
      number: (text) => (exact ? number(text, literalSize(text)) : float(`'${text}'`)),
      column: (value, { storage }) => (counted ? plainText(value, storage) : exact ? value : float(value)),
      binary: (op, left, right) => (op === "/" ? divide(left, right) : `(${left} ${op} ${right})`),
      total: (value) => {
        if (fn === "count") return `count(${value})`;
        if (fn === "count_distinct") return `count(distinct ${value})`;
        // AVG itself would round.
        if (fn === "avg") return `(${float(`sum(${value})`)} / nullif(count(${value}), 0))`;
        return exact ? number(`${fn}(${value})`, TOTAL) : `${fn}(${value})`;
      },
    };
  },
  countRows: "count(*)",
  noTotal: "cast(null as number(1, 0))",
  number: literal,
  binary: (op, left, right) => {
    if (op === "/") return divide(left, right);
    return op === "*" ? `(${float(left)} * ${float(right)})` : `(${left} ${op} ${right})`;
  },
  float,
  groupBy: (columns) => columns.map((_, i) => i + 1).join(", "),
  label: (dimension) => dimension,
  order: (value, direction) => `${value}${direction ? ` ${direction}` : ""} nulls last`,
  first: (count, columns, rest, order = []) =>
    [`select ${columns}`, rest, ...(order.length ? [`order by ${order.join(", ")}`] : []), `limit ${count}`].join("\n"),
};
