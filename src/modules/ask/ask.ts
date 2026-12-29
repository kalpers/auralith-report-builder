import { offeredTables, reachableFrom, type Model } from "@/modules/model/types";
import { aggregates, baseTable, ReportError } from "@/modules/query/formula";
import { valueExpression } from "@/modules/query/compile";
import { suggestType, toDimension, type VisualChoice } from "@/modules/reports/build";
import type { Aggregation, Dimension, Grain, Measure, Value, Visual } from "@/modules/reports/definition";

/**
 * Turns a typed request, such as "revenue by region monthly", into a visual. It only matches words to
 * field names, so it needs no outside service and never guesses: words it doesn't know are reported.
 */
export type Answer = {
  /** `type` is what a person would choose, so it can be a pivot table. */
  visual?: Pick<Visual, "category" | "series" | "values" | "topN" | "sort"> & { type: VisualChoice };
  unknown: string[];
};

type Meaning =
  | { kind: "measure"; id: string }
  | { kind: "column"; table: string; column: string }
  | { kind: "table"; table: string }
  | { kind: "grain"; grain: Grain }
  | { kind: "agg"; agg: Aggregation }
  | { kind: "type"; type: VisualChoice }
  | { kind: "top" | "bottom" | "ignore" };

const stem = (word: string) =>
  word.length > 4 && word.endsWith("ies") ? `${word.slice(0, -3)}y` : word.length > 3 && /[^su]s$/.test(word) ? word.slice(0, -1) : word;
const split = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const words = (text: string) => split(text).map(stem);

const COMMON: [string, Meaning][] = [
  ...(["year", "quarter", "month", "week", "day"] as const).flatMap((grain): [string, Meaning][] => [
    [grain, { kind: "grain", grain }],
    [grain === "day" ? "daily" : `${grain}ly`, { kind: "grain", grain }],
  ]),
  ["over time", { kind: "grain", grain: "month" }],
  ["trend", { kind: "grain", grain: "month" }],
  ["day of the week", { kind: "grain", grain: "weekday" }],
  ["weekday", { kind: "grain", grain: "weekday" }],
  ["month of the year", { kind: "grain", grain: "month_name" }],
  ["total", { kind: "agg", agg: "sum" }],
  ["sum of", { kind: "agg", agg: "sum" }],
  ["average", { kind: "agg", agg: "avg" }],
  ["highest", { kind: "agg", agg: "max" }],
  ["lowest", { kind: "agg", agg: "min" }],
  ["number of", { kind: "agg", agg: "count" }],
  ["count of", { kind: "agg", agg: "count" }],
  ["how many", { kind: "agg", agg: "count" }],
  ["unique", { kind: "agg", agg: "count_distinct" }],
  ["top", { kind: "top" }],
  ["bottom", { kind: "bottom" }],
  ...(["column", "bar", "line", "area", "donut", "scatter", "card", "table", "matrix", "pivot"] as const).map(
    (type): [string, Meaning] => [type, { kind: "type", type }],
  ),
  ["pie", { kind: "type", type: "donut" }],
  ["pivot table", { kind: "type", type: "pivot" }],
  ...["by", "per", "for each", "and", "the", "a", "an", "of", "in", "on", "as", "show", "me", "chart", "graph", "with", "versus", "vs", "split", "across", "what is", "my", "compare", "to", "for"].map(
    (word): [string, Meaning] => [word, { kind: "ignore" }],
  ),
];

function vocabulary(model: Model, measures: Measure[]) {
  // Earlier entries win when two things have the same name.
  const entries: [string[], Meaning][] = [];
  for (const measure of measures) entries.push([words(measure.name), { kind: "measure", id: measure.id }]);
  const tables = offeredTables(model);
  for (const table of tables) {
    for (const column of table.columns) {
      // A name without words, such as "%", would otherwise claim the table's own name.
      if (column.isKey || !words(column.label).length) continue;
      const meaning: Meaning = { kind: "column", table: table.key, column: column.name };
      entries.push([words(column.label), meaning], [[...words(table.label), ...words(column.label)], meaning]);
    }
  }
  for (const table of tables) entries.push([words(table.label), { kind: "table", table: table.key }]);
  for (const [phrase, meaning] of COMMON) entries.push([words(phrase), meaning]);
  return entries.filter(([phrase]) => phrase.length > 0);
}

/** The date most likely meant by "by month": one every value can use, on the table most others point to. */
function likelyDate(model: Model, measures: Measure[], values: Value[]): Dimension | undefined {
  let reaches: Map<string, unknown>[] = [];
  try {
    reaches = values.flatMap((value) =>
      aggregates(valueExpression(model, { measures }, value)).map((item) => reachableFrom(model, baseTable(model, item))),
    );
  } catch (error) {
    if (!(error instanceof ReportError)) throw error;
  }
  const incoming = (table: string) => model.relationships.filter((edge) => edge.to === table).length;
  return offeredTables(model)
    .filter((table) => reaches.every((reach) => reach.has(table.key)))
    .flatMap((table) => table.columns.filter((column) => column.type === "date").map((column) => ({ table: table.key, column: column.name, isKey: column.isKey })))
    .sort((a, b) => incoming(b.table) - incoming(a.table) || Number(a.isKey) - Number(b.isKey))
    .map(({ table, column }) => ({ table, column }))[0];
}

export function ask(text: string, model: Model, measures: Measure[]): Answer {
  const terms = vocabulary(model, measures);
  const typed = split(text);
  const input = typed.map(stem);
  const longest = Math.max(...terms.map(([phrase]) => phrase.length));
  const unknown: string[] = [];
  const values: Value[] = [];
  const dimensions: Dimension[] = [];
  const grains: Grain[] = [];
  let agg: Aggregation | undefined;
  let type: VisualChoice | undefined;
  let topN: number | undefined;
  let sort: Visual["sort"] = "auto";

  for (let at = 0; at < input.length; ) {
    let length = Math.min(longest, input.length - at);
    let meaning: Meaning | undefined;
    for (; length > 0 && !meaning; length--) {
      const phrase = input.slice(at, at + length).join(" ");
      meaning = terms.find(([term]) => term.join(" ") === phrase)?.[1];
      if (meaning) break;
    }
    if (!meaning) {
      unknown.push(typed[at]!);
      at++;
      continue;
    }
    at += length;
    switch (meaning.kind) {
      case "measure":
        values.push({ type: "measure", id: meaning.id });
        agg = undefined;
        break;
      case "table":
        values.push({ type: "column", table: meaning.table, column: "*", agg: "count" });
        agg = undefined;
        break;
      case "column": {
        const { table, column } = meaning;
        const isNumber = model.tables.find((item) => item.key === table)?.columns.find((item) => item.name === column)?.type === "number";
        if (isNumber) values.push({ type: "column", table, column, agg: agg ?? "sum" });
        else if (agg === "count" || agg === "count_distinct") values.push({ type: "column", table, column, agg: "count_distinct" });
        else dimensions.push(toDimension(model, { kind: "column", table, column })!);
        agg = undefined;
        break;
      }
      case "grain":
        grains.push(meaning.grain);
        break;
      case "agg":
        agg = meaning.agg;
        break;
      case "type":
        type = meaning.type;
        break;
      case "top":
      case "bottom": {
        sort = meaning.kind === "top" ? "value_desc" : "value_asc";
        const count = Number(input[at]);
        topN = 10;
        if (Number.isInteger(count) && count >= 1 && count <= 1000) {
          topN = count;
          at++;
        }
        break;
      }
    }
  }

  for (const grain of grains) {
    const dated = dimensions.find((field) => field.grain);
    if (dated) dated.grain = grain;
    else {
      const date = likelyDate(model, measures, values);
      if (date) dimensions.unshift({ ...date, grain });
      else unknown.push(grain);
    }
  }
  if (!values.length && !dimensions.length) return { unknown };

  // Time reads best along the axis.
  dimensions.sort((a, b) => Number(!a.grain) - Number(!b.grain));
  const listed = type === "table" || (!values.length && type === undefined);
  const category = listed ? dimensions : dimensions.slice(0, 1);
  const series = listed ? [] : dimensions.slice(1, 2);
  const visual = { category, series, values };
  return {
    visual: { ...visual, type: type ?? suggestType(model, visual), sort, ...(topN && !series.length && { topN }) },
    unknown,
  };
}
