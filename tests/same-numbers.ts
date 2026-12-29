import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { explain } from "@/modules/query/explain";
import { getModel, runQuery, type Cell } from "@/modules/query/run";
import { GRAINS, type Condition, type Dimension, type Filter, type Measure, type QuerySpec, type Value } from "@/modules/reports/definition";
import { sampleMeasures } from "@/modules/reports/sample";

/** Asks another kind of database the same questions as the PostgreSQL sample. Both must hold the same data. */

/** Someone without row rules. */
export const anyone: { id: string } = { id: randomUUID() };

/** Names without quotes are kept in capitals by Snowflake. */
export function inCapitals<T>(question: T): T {
  return JSON.parse(JSON.stringify(question), (key, value: unknown) =>
    (key === "table" || key === "column") && typeof value === "string" ? value.toUpperCase() : value) as T;
}

export const ask = async (source: string | null, rest: Partial<QuerySpec>, person = anyone) =>
  runQuery(person, source, { dimensions: [], values: [], filters: [], measures: sampleMeasures, sort: "category", limit: 5000, ...rest });
export const field = (key: string, grain?: Dimension["grain"]): Dimension => {
  const [schema, table, column] = key.split(".");
  return { table: `${schema}.${table}`, column: column!, ...(grain && { grain }) };
};
export const measure = (id: string): Value => ({ type: "measure", id });
export const of = (key: string, agg: Extract<Value, { type: "column" }>["agg"]): Value => ({ type: "column", ...(({ table, column }) => ({ table, column }))(field(key)), agg });
export const region = field("sales.regions.region");
export const month = field("sales.calendar.date", "month");

/** The same rows, with numbers that agree to 12 digits. */
export function expectSame(mine: Cell[][], theirs: Cell[][], about: string) {
  expect(mine.length, about).toBe(theirs.length);
  mine.forEach((row, i) => row.forEach((cell, j) => {
    const other = theirs[i]![j]!;
    if (typeof cell !== "number" || typeof other !== "number") expect(cell, about).toBe(other);
    else expect(Math.abs(cell - other), `${about}: ${cell} and ${other}`).toBeLessThanOrEqual(1e-12 * Math.max(Math.abs(cell), Math.abs(other)));
  }));
}

/** `capitals` is for databases that write their own names in capitals. */
export const giveTheSameNumbers = (other: () => string, capitals = false) => describe("the same data in both databases", () => {
  const named = <T,>(source: string | null, question: T) => (capitals && source !== null ? inCapitals(question) : question);
  const askBoth = (source: string | null, question: Partial<QuerySpec>) => ask(source, named(source, question));
  const dimensions: [string, Dimension[]][] = [
    ["nothing", []], ["region", [region]], ["product", [field("sales.products.product")]], ["returned", [field("sales.orders.is_returned")]],
    ["quantity", [field("sales.order_items.quantity")]], ["discount", [field("sales.order_items.discount")]],
    ["region and month", [region, month]], ["channel, region and weekday", [field("sales.channels.channel"), region, field("sales.calendar.date", "weekday")]],
    ...GRAINS.map((grain): [string, Dimension[]] => [grain, [field("sales.calendar.date", grain)]]),
  ];
  const measures: Measure[] = [
    ...sampleMeasures,
    { id: "odd", name: "Odd", format: "number", formula: "-[Revenue] + 2 * (COUNT(order_items) - SUM(-order_items.quantity / 3)) / 0.5 - 0.0001" },
  ];
  const ids = ["revenue", "cost", "margin", "orders", "aov", "odd"];
  const aggregations = (["sum", "avg", "min", "max", "count", "count_distinct"] as const).map((agg) => of("sales.order_items.unit_price", agg));

  it.each(dimensions)("gives the same fields by %s", async (name, split) => {
    const questions: Partial<QuerySpec>[] = [
      { values: ids.map(measure), measures }, { values: aggregations }, { values: [measure("revenue")], sort: "value_desc", limit: 7 }, ...(split.length ? [{}] : []),
    ];
    for (const question of questions) {
      const [mine, theirs] = await Promise.all([other(), null].map((source) => askBoth(source, { dimensions: split, ...question })));
      expectSame(mine!.rows, theirs!.rows, `${name} ${JSON.stringify(question.values?.length)}`);
      expect(mine!.truncated).toBe(theirs!.truncated);
    }
  });

  it("gives the same when totals come from two tables", async () => {
    for (const split of [[], [region], [month], [region, month], [field("sales.channels.channel"), region]]) {
      const values = ["revenue", "spend", "return"].map(measure);
      const [mine, theirs] = await Promise.all([other(), null].map((source) => askBoth(source, { dimensions: split, values })));
      expectSame(mine!.rows, theirs!.rows, JSON.stringify(split));
    }
  });

  it("gives the same under every kind of filter", async () => {
    const day = field("sales.calendar.date");
    const filters: Filter[] = [
      { field: region, test: { op: "in", values: ["West", "North"] } }, { field: region, test: { op: "not_in", values: ["West", null] } },
      { field: region, test: { op: "in", values: [] } }, { field: region, test: { op: "not_in", values: [] } }, { field: region, test: { op: "in", values: [null] } },
      { field: field("sales.customers.customer"), test: { op: "contains", text: "wOR" } }, { field: field("sales.customers.customer"), test: { op: "contains", text: "_%[" } },
      { field: field("sales.orders.is_returned"), test: { op: "in", values: ["true"] } }, { field: field("sales.order_items.quantity"), test: { op: "in", values: ["3"] } },
      { field: field("sales.order_items.discount"), test: { op: "in", values: ["0.10"] } }, { field: field("sales.order_items.discount"), test: { op: "range", min: "0.1", max: "0.1500" } },
      { field: day, test: { op: "range", min: "2026-01-30", max: "2026-02-02" } }, { field: field("sales.calendar.date", "weekday"), test: { op: "in", values: ["7"] } },
      { field: month, test: { op: "in", values: ["2026-03-01"] } },
    ];
    const [customer, returned, quantity, days] = [filters[5]!, filters[7]!, filters[8]!, filters[11]!];
    const conditions: Condition[][] = [
      ...filters.map((filter) => [filter]),
      [{ any: [filters[0]!, customer] }], [{ any: [returned, days, filters[1]!] }], [{ any: [quantity, filters[10]!] }, { any: [days, filters[13]!] }], [{ any: [filters[2]!, returned] }, filters[0]!], [{ any: filters }],
    ];
    for (const filters of conditions) {
      const [mine, theirs] = await Promise.all([other(), null].map((source) => askBoth(source, { dimensions: [region], values: [measure("revenue"), measure("orders")], filters })));
      expectSame(mine!.rows, theirs!.rows, JSON.stringify(filters));
    }
  });

  it("finds the same tables, types, keys and links, and explains a change in the same way", async () => {
    const [mine, theirs] = await Promise.all([getModel(other()), getModel(null)]);
    const small = <T,>(value: T) => (capitals ? (JSON.parse(JSON.stringify(value).toLowerCase()) as T) : value);
    // Left out: the tests' own "odd" tables. Sorted, because "_" comes before small letters but after capitals.
    const plain = ({ tables }: typeof mine) =>
      small(tables.filter((table) => table.schema.toLowerCase() !== "odd").map((table) => ({ ...table, columns: table.columns.map((column) => ({ ...column, storage: undefined })) }))).sort((a, b) => (a.key < b.key ? -1 : 1));
    expect(plain(mine)).toEqual(plain(theirs));
    const links = ({ relationships }: typeof mine) => small(relationships.map(({ from, to, columns }) => JSON.stringify({ from, to, columns }))).sort();
    expect(links(mine)).toEqual(links(theirs));
    const period = String((await ask(null, { dimensions: [month] })).rows.at(-1)![0]);
    const [here, there] = await Promise.all([other(), null].map((source) => explain(anyone, source, named(source, { value: measure("revenue"), field: month, period, filters: [], measures: sampleMeasures }))));
    expect(small(here!.drivers.map((driver) => driver.field))).toEqual(small(there!.drivers.map((driver) => driver.field)));
    expect(here!.current).toBeCloseTo(there!.current, 4);
  });
});
