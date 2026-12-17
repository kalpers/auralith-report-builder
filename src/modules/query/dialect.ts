import type { ModelColumn } from "@/modules/model/types";
import type { Aggregation, Grain } from "@/modules/reports/definition";

import type { Operator, RowExpression } from "./formula";

/** A column as SQL, with what the model knows about how it is stored. */
export type Stored = Pick<ModelColumn, "type" | "storage">;

/**
 * How one kind of database writes what differs between them. Everything else in a query is the same SQL
 * everywhere, and is written in compile.ts. Arguments are SQL, unless they say otherwise.
 */
export type Dialect = {
  /** The most values one query can take. */
  mostValues: number;
  /** Makes a name from the model safe. The only way a name gets into SQL. */
  quote: (name: string) => string;
  /** The place of a value, counted from 1. Values are always sent apart from the SQL, and `value` only shows its size. */
  parameter: (position: number, type: "text" | "number" | "date", value: string) => string;
  /** Anything but a date as text. A filter can send the same text back. */
  text: (value: string, column: Stored) => string;
  /** A part of a date as text, in the same form everywhere: 2026-02-01, or a number. Weekdays count from Monday, 1. */
  datePart: (grain: Grain, date: string, column: Stored) => string;
  /** To put numbers that were turned into text in order. */
  sortable: (text: string) => string;
  dayAfter: (date: string) => string;
  /** Whether a text has another one in it, whatever the letter case. `bind` takes the pattern to look for. */
  contains: (value: string, column: Stored, text: string, bind: (pattern: string) => string) => string;
  always: string;
  never: string;
  /** Also true when the condition is unknown, because of a blank. */
  isNotTrue: (condition: string) => string;
  /** How to calculate with the columns of one row, and then add up the rows. It must not round or run over. */
  aggregation: (fn: Aggregation, argument: RowExpression, stored: (table: string, column: string) => Stored | undefined) => {
    number: (literal: string) => string;
    column: (value: string, column: Stored) => string;
    binary: (op: Operator, left: string, right: string) => string;
    total: (value: string) => string;
  };
  countRows: string;
  /** Holds the place of a total that is worked out elsewhere. */
  noTotal: string;
  /** How to calculate with totals. */
  number: (literal: string) => string;
  binary: (op: Operator, left: string, right: string) => string;
  /** The way numbers are sent to the browser. */
  float: (value: string) => string;
  /** Groups by the first columns of the select list, which are these. */
  groupBy: (columns: string[]) => string;
  /** A grouped text under its own name, written in one way when the database treats several as equal. */
  label: (dimension: string) => string;
  /** Blanks come last, whichever way it goes. */
  order: (value: string, direction?: "asc" | "desc") => string;
  /** A select that stops after `count` rows. `rest` starts at "from", and `order` uses the names of the columns. */
  first: (count: number, columns: string, rest: string, order?: string[]) => string;
};
