import type { Operator } from "./formula";
import type { Dialect } from "./dialect";

const day = (date: string) => `to_char(${date}, 'YYYY-MM-DD')`;
const startOf = (part: string, date: string) => day(`date_trunc('${part}', ${date})`);
const numeric = (value: string) => `${value}::numeric`;
const PARAMETERS = { text: "text", number: "numeric", date: "date" } as const;

/** Every number is a `numeric`, which is exact. */
const binary = (op: Operator, left: string, right: string) =>
  op === "/" ? `(${left} / ${numeric(`nullif(${right}, 0)`)})` : `(${left} ${op} ${right})`;

export const postgresDialect: Dialect = {
  mostValues: 65_000,
  quote: (name) => `"${name.replaceAll('"', '""')}"`,
  parameter: (position, type) => `$${position}::${PARAMETERS[type]}`,
  text: (value) => `${value}::text`,
  datePart: (grain, date) => {
    switch (grain) {
      case "day":
        return day(date);
      case "weekday":
        return `extract(isodow from ${date})::int::text`;
      case "month_name":
        return `extract(month from ${date})::int::text`;
      default:
        return startOf(grain, date);
    }
  },
  sortable: numeric,
  dayAfter: (date) => `${date} + 1`,
  contains: (value, _column, text, bind) => `${value}::text ilike ${bind(`%${text.replace(/[\\%_]/g, "\\$&")}%`)}`,
  always: "true",
  never: "false",
  isNotTrue: (condition) => `${condition} is not true`,
  aggregation: (fn) => ({
    number: (literal) => literal,
    column: (value) => value,
    binary,
    total: (value) => numeric(fn === "count_distinct" ? `count(distinct ${value})` : `${fn}(${value})`),
  }),
  countRows: numeric("count(*)"),
  noTotal: numeric("null"),
  number: numeric,
  binary,
  float: (value) => `${value}::float8`,
  groupBy: (columns) => columns.map((_, i) => i + 1).join(", "),
  label: (dimension) => dimension,
  order: (value, direction) => `${value}${direction ? ` ${direction}` : ""} nulls last`,
  first: (count, columns, rest, order = []) =>
    [`select ${columns}`, rest, ...(order.length ? [`order by ${order.join(", ")}`] : []), `limit ${count}`].join("\n"),
};
