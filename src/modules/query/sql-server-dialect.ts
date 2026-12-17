import type { Dialect } from "./dialect";
import { exactSize, fitsTotal, literalSize, sizeOf, TOTAL, type Size } from "./exact";
import type { Operator } from "./formula";

const decimal = (value: string, { whole, decimals }: Size) => `cast(${value} as decimal(${whole + decimals}, ${decimals}))`;
const float = (value: string) => `cast(${value} as float)`;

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
    const exact = exactSize(argument, stored) !== undefined;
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
