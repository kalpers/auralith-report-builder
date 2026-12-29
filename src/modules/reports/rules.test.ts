import { describe, expect, it } from "vitest";

import { ask } from "@/modules/ask/ask";
import { withNames, type FieldName } from "@/modules/model/names";
import type { Model, ModelColumn } from "@/modules/model/types";
import { compile } from "@/modules/query/compile";
import { postgresDialect } from "@/modules/query/postgres-dialect";
import { previousPeriod, unevenness } from "@/modules/query/explain";
import { aggregates, checkMeasure, isAdditive, resolveFormula } from "@/modules/query/formula";

import { activeFilters, addField, addFilter, addToWell, changeType, choiceOf, inSentence, missing, newVisual, showsTotals, shownDimensions, shownValues, visualFromField, visualQuery, visualTitle, wellsOf } from "./build";
import { conditionSchema, definitionSchema, MOST_FILTERS, type Filter, type Measure, type QuerySpec } from "./definition";
import { sampleMeasures, sampleReport } from "./sample";

const column = (name: string, type: ModelColumn["type"], isKey = false): ModelColumn => ({
  name, type, isKey, label: name.charAt(0).toUpperCase() + name.slice(1).replaceAll("_", " "),
});
const table = (name: string, columns: ModelColumn[]) => ({
  key: `sales.${name}`, schema: "sales", name, label: name.charAt(0).toUpperCase() + name.slice(1).replaceAll("_", " "), columns,
});
const link = (from: string, to: string, by: string, key = "id") => ({
  from: `sales.${from}`, to: `sales.${to}`, columns: [[by, key]] as [string, string][],
});

const model: Model = {
  tables: [
    table("calendar", [column("date", "date")]),
    table("channels", [column("id", "number", true), column("channel", "text")]),
    table("customers", [column("id", "number", true), column("customer", "text"), column("region_id", "number", true)]),
    table("marketing_spend", [column("spend_date", "date", true), column("amount", "number")]),
    table("order_items", [column("order_id", "number", true), column("quantity", "number"), column("unit_price", "number"), column("discount", "number")]),
    table("orders", [column("id", "number", true), column("order_date", "date", true)]),
    table("products", [column("id", "number", true), column("category", "text"), column("unit_cost", "number")]),
    table("regions", [column("id", "number", true), column("region", "text")]),
  ],
  relationships: [
    link("customers", "regions", "region_id"),
    link("marketing_spend", "calendar", "spend_date", "date"),
    link("marketing_spend", "regions", "region_id"),
    link("order_items", "orders", "order_id"),
    link("order_items", "products", "product_id"),
    link("orders", "calendar", "order_date", "date"),
    link("orders", "channels", "channel_id"),
    link("orders", "customers", "customer_id"),
  ],
};

const measure = (formula: string, name = "Test"): Measure => ({ id: name, name, formula, format: "number" });
const check = (formula: string) => checkMeasure(model, sampleMeasures, measure(formula));
const region = { table: "sales.regions", column: "region" };
const category = { table: "sales.products", column: "category" };
const revenue = { type: "measure", id: "revenue" } as const;
const spec = (rest: Partial<QuerySpec>): QuerySpec => ({
  dimensions: [], values: [], filters: [], measures: sampleMeasures, sort: "category", limit: 100, ...rest,
});

describe("formulas", () => {
  it("accepts calculations, other measures and any letter case", () => {
    expect(check("sum(Order_Items.Quantity) / 2")).toBeUndefined();
    expect(check("-[Revenue] + [cost of goods] * (1 + 2)")).toBeUndefined();
    expect(check('COUNT("orders")')).toBeUndefined();
  });

  it.each([
    ["", /Write a formula/],
    ["SUM(order_items.quantity", /Expected "\)" at the end/],
    ["SUM(nope.quantity)", /no table called "nope"/],
    ["SUM(order_items.nope)", /no column called "nope"/],
    ["SUM(products.category)", /isn't a number/],
    ["order_items.quantity", /inside a function/],
    ["MEDIAN(order_items.quantity)", /isn't a function/],
    ["SUM(SUM(order_items.quantity))", /can't go inside another function/],
    ["[Test] + 1", /refers back to itself/],
    ["1 + 2", /at least one function/],
    ["SUM(order_items.quantity); drop table x", /Can't read the formula from ";/],
    ["SUM(marketing_spend.amount * order_items.quantity)", /no link leads/],
  ])("explains what is wrong with %j", (formula, message) => expect(check(formula)).toMatch(message));

  it("stops measures that double each other from growing without end", () => {
    const chain = Array.from({ length: 40 }, (_, i) =>
      measure(i ? `[M${i - 1}] + [M${i - 1}]` : "SUM(order_items.quantity)", `M${i}`),
    );
    expect(() => resolveFormula(model, chain, "[M39]")).toThrow(/too long/);
  });

  it("knows which values add up", () => {
    const additive = (formula: string) => isAdditive(resolveFormula(model, sampleMeasures, formula));
    expect(additive("[Revenue] - [Cost of goods]")).toBe(true);
    expect(additive("2 * SUM(order_items.quantity) / 100")).toBe(true);
    expect(additive("[Gross margin]")).toBe(false);
    expect(additive("AVG(order_items.quantity)")).toBe(false);
    expect(additive("COUNT_DISTINCT(order_items.order_id)")).toBe(false);
    expect(aggregates(resolveFormula(model, sampleMeasures, "[Gross margin]"))).toHaveLength(3);
  });
});

describe("queries", () => {
  it("never puts a filter's value in the SQL", () => {
    const evil = "x'; drop table sales.orders; --";
    const query = compile(postgresDialect, model, spec({
      dimensions: [region], values: [revenue],
      filters: [{ field: region, test: { op: "in", values: [evil] } }, { field: region, test: { op: "contains", text: "50%_" } }],
    }), []);
    expect(query.text).not.toContain("drop table");
    expect(query.params).toEqual([evil, "%50\\%\\_%"]);
  });

  it("refuses fields that aren't in the model", () => {
    expect(() => compile(postgresDialect, model, spec({ dimensions: [{ table: "pg_catalog.pg_authid", column: "rolpassword" }] }), [])).toThrow(/no longer/);
  });

  it("refuses to split a value by a field that would repeat rows", () => {
    expect(() => compile(postgresDialect, model, spec({ dimensions: [category], values: [{ type: "measure", id: "spend" }] }), [])).toThrow(
      /Marketing spend can't be split by Products: Category/,
    );
  });

  it("totals tables apart, and reports a filter that only reaches some of them", () => {
    const query = compile(postgresDialect, model, spec({
      dimensions: [region], values: [{ type: "measure", id: "return" }],
      filters: [{ field: category, test: { op: "in", values: ["Desks"] } }],
    }), []);
    expect(query.text.match(/union all/g)).toHaveLength(1);
    expect(query.skippedFilters).toEqual(["Products: Category"]);
  });

  it("skips a group as a whole when one of its fields is out of reach, and still uses the other filters", () => {
    const desks: Filter = { field: category, test: { op: "in", values: ["Desks"] } };
    const west: Filter = { field: region, test: { op: "in", values: ["West"] } };
    const query = compile(postgresDialect, model, spec({ values: [{ type: "measure", id: "spend" }], filters: [{ any: [desks, west] }, west] }), []);
    expect(query.skippedFilters).toEqual(["Products: Category or Regions: Region"]);
    expect(query.params).toEqual(["West"]);
    // Nothing matches an empty group, just as nothing is in an empty list.
    expect(compile(postgresDialect, model, spec({ values: [revenue], filters: [{ any: [] }] }), []).text).toContain(postgresDialect.never);
  });

  it("never skips a row rule, and keeps its values out of the SQL", () => {
    const rule = { id: "rule", table: region.table, column: region.column, values: ["x' or true --"], openTables: [] };
    const query = compile(postgresDialect, model, spec({ dimensions: [region], values: [revenue] }), [rule]);
    expect(query.text).not.toContain("or true");
    expect(query.params).toEqual(rule.values);
    const products = spec({ dimensions: [category] });
    expect(() => compile(postgresDialect, model, products, [rule])).toThrow(/Products can't be limited to that part/);
    expect(compile(postgresDialect, model, products, [{ ...rule, openTables: [category.table] }]).params).toEqual([]);
    // Open only means "when no link leads there": a table the rule can limit always is.
    expect(compile(postgresDialect, model, spec({ dimensions: [region] }), [{ ...rule, openTables: [region.table] }]).params).toEqual(rule.values);
  });
});

describe("building", () => {
  const item = (tableName: string, name: string) => ({ kind: "column", table: `sales.${tableName}`, column: name }) as const;

  it("picks a chart from what is dropped", () => {
    const card = visualFromField(model, { kind: "measure", id: "revenue" }, { x: 0, y: 0 });
    expect(card.type).toBe("card");
    const bar = addField(model, card, item("regions", "region"));
    expect([bar.type, bar.category]).toEqual(["bar", [region]]);
    const split = addField(model, bar, item("channels", "channel"));
    expect(split.series).toEqual([{ table: "sales.channels", column: "channel" }]);
    const line = addField(model, visualFromField(model, item("calendar", "date"), { x: 0, y: 0 }), { kind: "measure", id: "revenue" });
    expect(line.type).toBe("line");
  });

  it("shows one drill level at a time and filters by the levels above", () => {
    const chart = { ...newVisual("bar", { x: 0, y: 0 }), values: [revenue], category: [region, category] };
    expect(visualQuery(model, chart, [], [], sampleMeasures)!.dimensions).toEqual([region]);
    const inside = { field: region, test: { op: "in" as const, values: ["West"] } };
    const query = visualQuery(model, chart, [inside], [], sampleMeasures)!;
    expect([query.dimensions, query.filters]).toEqual([[category], [inside]]);
  });

  it("sends the measures a value depends on, and no others", () => {
    const card = { ...newVisual("card", { x: 0, y: 0 }), values: [{ type: "measure" as const, id: "margin" }] };
    expect(visualQuery(model, card, [], [], sampleMeasures)!.measures.map((item) => item.id)).toEqual(["revenue", "cost", "margin"]);
  });

  it("switches between a matrix and a pivot table without losing fields", () => {
    const matrix = { ...newVisual("matrix", { x: 0, y: 0 }), title: "Mine", category: [region, category], series: [{ table: "sales.channels", column: "channel" }], values: [revenue, { type: "measure" as const, id: "margin" }] };
    const pivot = changeType({ ...matrix, totals: false }, "pivot");
    expect([pivot.type, choiceOf(pivot), showsTotals(pivot), showsTotals({ ...pivot, totals: true })]).toEqual(["matrix", "pivot", false, true]);
    expect(changeType(pivot, "matrix")).toEqual(matrix);
    expect(shownDimensions(pivot, [])).toHaveLength(3);
    expect(shownValues(pivot)).toHaveLength(2);
    // A chart still takes one legend and then one value, whatever a matrix left behind.
    const chart = changeType({ ...pivot, series: [region, category] }, "column");
    expect([shownDimensions(chart, []), shownValues(chart), chart.layout]).toEqual([[region, region], [revenue], undefined]);
  });

  it("divides nine fields between the rows and columns of a pivot table", () => {
    const grains = ["year", "quarter", "month", "week", "day", "weekday", "month_name"] as const;
    const fields = [region, category, ...grains.map((grain) => ({ table: "sales.calendar", column: "date", grain }))];
    const pivot = { ...newVisual("pivot", { x: 0, y: 0 }), values: [revenue] };
    const most = (visual: typeof pivot) => wellsOf(visual).slice(0, 2).map((well) => well.max);
    expect(most({ ...pivot, category: fields.slice(0, 5) })).toEqual([9, 4]);
    expect(most({ ...pivot, category: fields.slice(0, 5), series: fields.slice(5) })).toEqual([5, 4]);
    const full = { ...pivot, category: fields };
    expect(addToWell(model, full, "series", item("channels", "channel"))).toBe(full);
    expect(shownDimensions({ ...full, series: [region] }, [])).toHaveLength(9);
    expect(missing({ ...pivot, series: [region] })).toBeUndefined();
    expect(missing(pivot)).toBe("Drop a field to group by");
    const page = { id: "p", name: "P", filters: [], visuals: [full] };
    expect(definitionSchema.parse({ version: 1, measures: [], pages: [page] }).pages[0]!.visuals[0]).toEqual(full);
  });

  it("has a valid sample report", () => {
    expect(definitionSchema.safeParse(sampleReport()).error).toBeUndefined();
    for (const item of sampleMeasures) expect(checkMeasure(model, sampleMeasures, item)).toBeUndefined();
  });
});

describe("groups of filters", () => {
  const west: Filter = { field: region, test: { op: "in", values: ["West"] } };
  const empty: Filter = { field: category, test: { op: "in", values: [] } };

  it("only count what is chosen, so an unfinished filter doesn't let everything through", () => {
    expect(activeFilters([empty, west, { any: [empty, west] }, { any: [empty] }, { any: [] }])).toEqual([west, { any: [west] }]);
  });

  it("take filters up to the most the report format takes", () => {
    expect(addFilter([west, { any: [] }], empty, 1)).toEqual([west, { any: [empty] }]);
    expect(addFilter([west], empty)).toEqual([west, empty]);
    const full = { any: Array.from({ length: MOST_FILTERS }, () => west) };
    expect(addFilter([full], empty, 0)).toEqual([full]);
    expect(conditionSchema.safeParse(full).success).toBe(true);
    expect(conditionSchema.safeParse({ any: [...full.any, west] }).success).toBe(false);
    // Groups don't hold other groups.
    expect(conditionSchema.safeParse({ any: [{ any: [west] }] }).success).toBe(false);
  });
});

describe("ask", () => {
  const run = (text: string) => ask(text, model, sampleMeasures);

  it("builds a chart from words", () => {
    expect(run("revenue by region")).toMatchObject({ visual: { type: "bar", values: [revenue], category: [region] }, unknown: [] });
    expect(run("Monthly revenue by region")).toMatchObject({
      visual: { type: "line", category: [{ table: "sales.calendar", column: "date", grain: "month" }], series: [region] },
    });
    expect(run("top 5 categories by gross margin as a column chart").visual).toMatchObject({ type: "column", topN: 5, sort: "value_desc", category: [category] });
    expect(run("average quantity").visual).toMatchObject({ type: "card", values: [{ agg: "avg", column: "quantity" }] });
    expect(run("number of customers by region").visual).toMatchObject({ values: [{ agg: "count_distinct", column: "customer" }] });
  });

  it("makes a pivot table when asked for one", () => {
    expect(run("revenue by region and category as a pivot table").visual).toMatchObject({ type: "pivot", category: [region], series: [category] });
    expect(run("matrix of revenue by region").visual).toMatchObject({ type: "matrix" });
  });

  it("says which words it doesn't know", () => {
    expect(run("revenue by planet")).toMatchObject({ unknown: ["planet"] });
    expect(run("revenue on mars").unknown).toEqual(["mars"]);
    expect(run("hello there")).toEqual({ unknown: ["hello", "there"] });
  });

  it("goes by the names people see, and leaves out what is hidden", () => {
    const name = (table: string, column: string | null, rest: Partial<FieldName>): FieldName => ({ table: `sales.${table}`, column, label: "", description: "", hidden: false, ...rest });
    const named = withNames(model, [name("regions", "region", { label: "Sales area" }), name("products", "category", { hidden: true }), name("products", "unit_cost", { label: "Buying price" }), name("customers", null, { hidden: true }), name("channels", "channel", { label: "%" })]);
    const on = (text: string) => ask(text, named, sampleMeasures);
    expect(on("revenue by sales area")).toMatchObject({ visual: { category: [region] }, unknown: [] });
    expect(on("average buying price").visual).toMatchObject({ values: [{ agg: "avg", column: "unit_cost" }] });
    expect(on("average unit cost").unknown).toEqual(["unit", "cost"]);
    expect(on("revenue by category").unknown).toEqual(["category"]);
    expect(on("revenue by customer").unknown).toEqual(["customer"]);
    expect(on("channels").visual).toMatchObject({ values: [{ table: "sales.channels", column: "*" }] });
  });
});

it("keeps abbreviations in titles", () => {
  expect(["Net sales", "VAT", "Q1 sales", "ID", "Sales in Europe", "Über alles", "iPhone"].map(inSentence))
    .toEqual(["net sales", "VAT", "Q1 sales", "ID", "sales in Europe", "über alles", "iPhone"]);
  const named = withNames(model, [{ table: "sales.order_items", column: "quantity", label: "VAT paid", description: "", hidden: false }]);
  const visual = { ...newVisual("bar", { x: 0, y: 0 }), category: [region], values: [{ type: "column" as const, table: "sales.order_items", column: "quantity", agg: "sum" as const }] };
  expect(visualTitle(named, [], visual)).toBe("Total VAT paid by region");
});

describe("explaining a change", () => {
  it("finds the period before", () => {
    expect(previousPeriod("2026-01-01", "month")).toBe("2025-12-01");
    expect(previousPeriod("2026-01-01", "quarter")).toBe("2025-10-01");
    expect(previousPeriod("2026-03-02", "week")).toBe("2026-02-23");
  });

  it("scores an even change as no explanation", () => {
    const item = (previous: number, current: number) => ({ value: null, previous, current, change: current - previous });
    expect(unevenness([item(100, 50), item(200, 100)])).toBe(0);
    expect(unevenness([item(100, 0), item(100, 100)])).toBe(100);
  });
});
