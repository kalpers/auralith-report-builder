import type { Grain } from "@/modules/reports/definition";

/**
 * How one kind of database writes what differs between them. Everything else in a query is the same SQL
 * everywhere, and is written in compile.ts. Arguments are SQL, unless they say otherwise.
 */
export type Dialect = {
  /** Makes a name from the model safe. The only way a name gets into SQL. */
  quote: (name: string) => string;
  /** The place of a value, counted from 1. Values are always sent apart from the SQL. */
  parameter: (position: number, type: "text" | "number" | "date") => string;
  text: (value: string) => string;
  /** Exact, for calculating. */
  number: (value: string) => string;
  /** The way numbers are sent to the browser. */
  float: (value: string) => string;
  /** A part of a date as text, in a form that a filter can send back. Weekdays count from Monday, 1. */
  grain: Record<Grain, (date: string) => string>;
  dayAfter: (date: string) => string;
  /** Whether a text has another one in it, whatever the letter case. `bind` takes the pattern to look for. */
  contains: (value: string, text: string, bind: (pattern: string) => string) => string;
  always: string;
  never: string;
  /** Also true when the condition is unknown, because of a blank. */
  isNotTrue: (condition: string) => string;
  /** Groups by the first columns of the select list, which are these. */
  groupBy: (columns: string[]) => string;
  /** Blanks come last, whichever way it goes. */
  order: (value: string, direction?: "asc" | "desc") => string;
  /** A select of these columns that stops after `count` rows. `rest` starts at "from". */
  first: (count: number, columns: string, rest: string) => string;
};

const day = (date: string) => `to_char(${date}, 'YYYY-MM-DD')`;
const startOf = (part: string) => (date: string) => day(`date_trunc('${part}', ${date})`);

const PARAMETERS = { text: "text", number: "numeric", date: "date" } as const;

export const postgresDialect: Dialect = {
  quote: (name) => `"${name.replaceAll('"', '""')}"`,
  parameter: (position, type) => `$${position}::${PARAMETERS[type]}`,
  text: (value) => `${value}::text`,
  number: (value) => `${value}::numeric`,
  float: (value) => `${value}::float8`,
  grain: {
    year: startOf("year"),
    quarter: startOf("quarter"),
    month: startOf("month"),
    week: startOf("week"),
    day,
    weekday: (date) => `extract(isodow from ${date})::int::text`,
    month_name: (date) => `extract(month from ${date})::int::text`,
  },
  dayAfter: (date) => `${date} + 1`,
  contains: (value, text, bind) => `${value}::text ilike ${bind(`%${text.replace(/[\\%_]/g, "\\$&")}%`)}`,
  always: "true",
  never: "false",
  isNotTrue: (condition) => `${condition} is not true`,
  groupBy: (columns) => columns.map((_, i) => i + 1).join(", "),
  order: (value, direction) => `${value}${direction ? ` ${direction}` : ""} nulls last`,
  first: (count, columns, rest) => `select ${columns}\n${rest}\nlimit ${count}`,
};
