import { findColumn, findTable, type Model } from "@/modules/model/types";

import {
  newId, type Dimension, type Filter, type Measure, type QuerySpec, type Value, type Visual, type VisualType,
} from "./definition";

/** Something that can be dragged from the field list. */
export type FieldItem =
  | { kind: "column"; table: string; column: string }
  | { kind: "rows"; table: string }
  | { kind: "measure"; id: string };

export type WellName = "category" | "series" | "values";
export type Well = { name: WellName; label: string; hint: string; max: number };

const axis = (label: string): Well => ({ name: "category", label, hint: "Add more fields to drill down", max: 8 });
const chart: Well[] = [
  axis("Axis"),
  { name: "values", label: "Values", hint: "Numbers to plot", max: 4 },
  { name: "series", label: "Legend", hint: "Splits the first value by color", max: 1 },
];

export const WELLS: Record<VisualType, Well[]> = {
  column: chart,
  bar: chart,
  line: chart,
  area: chart,
  donut: [axis("Slices"), { name: "values", label: "Value", hint: "A total to divide", max: 1 }],
  scatter: [
    { name: "category", label: "Points", hint: "One dot for each item", max: 1 },
    { name: "values", label: "Across, then up", hint: "Two numbers to compare", max: 2 },
  ],
  card: [
    { name: "values", label: "Value", hint: "One number", max: 1 },
    { name: "category", label: "Trend", hint: "A date, for the change and the small line", max: 1 },
  ],
  table: [
    { name: "category", label: "Columns", hint: "Fields to list", max: 8 },
    { name: "values", label: "Values", hint: "Numbers for each row", max: 8 },
  ],
  matrix: [
    { name: "category", label: "Rows", hint: "Fields down the side", max: 3 },
    { name: "series", label: "Columns", hint: "A field across the top", max: 1 },
    { name: "values", label: "Value", hint: "One number for each cell", max: 1 },
  ],
  slicer: [{ name: "category", label: "Field", hint: "What people filter by", max: 1 }],
  text: [],
};

export const isChart = (type: VisualType) => ["column", "bar", "line", "area", "donut"].includes(type);

const SIZES: Partial<Record<VisualType, [number, number]>> = { card: [248, 152], slicer: [232, 200], text: [400, 80] };

export function newVisual(type: VisualType, at: { x: number; y: number }): Visual {
  const [w, h] = SIZES[type] ?? [520, 304];
  return { id: newId(), type, ...at, w, h, category: [], series: [], values: [], filters: [], sort: "auto", stacked: true };
}

const isDate = (model: Model, field: Dimension) => findColumn(model, field.table, field.column)?.type === "date";

export function toDimension(model: Model, item: FieldItem): Dimension | undefined {
  if (item.kind !== "column") return undefined;
  const field = { table: item.table, column: item.column };
  return isDate(model, field) ? { ...field, grain: "month" } : field;
}

export function toValue(model: Model, item: FieldItem): Value {
  if (item.kind === "measure") return { type: "measure", id: item.id };
  if (item.kind === "rows") return { type: "column", table: item.table, column: "*", agg: "count" };
  const column = findColumn(model, item.table, item.column);
  const number = column?.type === "number" && !column.isKey;
  return { type: "column", table: item.table, column: item.column, agg: number ? "sum" : "count_distinct" };
}

/** Whether a field is a number to total, as opposed to something to group by. */
export function isNumeric(model: Model, item: FieldItem) {
  if (item.kind !== "column") return true;
  const column = findColumn(model, item.table, item.column);
  return column?.type === "number" && !column.isKey;
}

/** Puts a field in one well. A full well swaps out its last field. */
export function addToWell(model: Model, visual: Visual, well: WellName, item: FieldItem): Visual {
  const max = WELLS[visual.type].find((entry) => entry.name === well)?.max ?? 1;
  const put = <Entry>(list: Entry[], entry: Entry) => {
    if (list.some((existing) => JSON.stringify(existing) === JSON.stringify(entry))) return list;
    return [...list.slice(0, max - 1), entry];
  };
  if (well === "values") return { ...visual, values: put(visual.values, toValue(model, item)) };
  const dimension = toDimension(model, item);
  if (!dimension) return visual;
  if (visual.type === "slicer" && dimension.grain) dimension.grain = "day";
  return { ...visual, [well]: put(visual[well], dimension) };
}

/** The type that suits a set of fields. */
export function suggestType(model: Model, visual: Pick<Visual, "category" | "series" | "values">): VisualType {
  const [first] = visual.category;
  if (!visual.values.length) return "table";
  if (!first) return "card";
  if (first.grain === "weekday" || first.grain === "month_name") return "column";
  return isDate(model, first) ? "line" : "bar";
}

/** Drops a field on a visual without saying where: it goes to the well that makes the most sense. */
export function addField(model: Model, visual: Visual, item: FieldItem): Visual {
  if (visual.type === "text") return visual;
  if (visual.type === "slicer") return addToWell(model, visual, "category", item);
  if (isNumeric(model, item)) {
    const next = addToWell(model, visual, "values", item);
    // A one-column list that gains a number becomes a chart.
    if (visual.type === "table" && !visual.values.length && visual.category.length === 1) {
      return { ...next, type: suggestType(model, next) };
    }
    return next;
  }
  const dimension = toDimension(model, item)!;
  if (visual.type === "card") {
    if (isDate(model, dimension) || !visual.values.length) return addToWell(model, visual, "category", item);
    const next: Visual = { ...visual, type: "bar", category: [dimension], w: Math.max(visual.w, 440), h: Math.max(visual.h, 280) };
    return next;
  }
  const hasLegend = WELLS[visual.type].some((well) => well.name === "series");
  const well = hasLegend && visual.category.length && !visual.series.length ? "series" : "category";
  return addToWell(model, visual, well, item);
}

/** A new visual for a field dropped on an empty part of the page. */
export function visualFromField(model: Model, item: FieldItem, at: { x: number; y: number }): Visual {
  return addField(model, newVisual(isNumeric(model, item) ? "card" : "table", at), item);
}

/** Leaves out filters with nothing chosen yet. They mean "everything". */
export const activeFilters = (filters: Filter[]) =>
  filters.filter(({ test }) => {
    if (test.op === "range") return Boolean(test.min || test.max);
    return test.op === "contains" ? test.text !== "" : test.values.length > 0;
  });

/** A visual's state while someone looks at it. None of it is saved. */
export type DrillPath = Filter[];

/** The fields a visual shows now. Charts show one drill level at a time. */
export function shownDimensions(visual: Visual, drill: DrillPath): Dimension[] {
  if (isChart(visual.type)) {
    const level = visual.category[Math.min(drill.length, visual.category.length - 1)];
    const series = visual.type === "donut" ? [] : visual.series;
    return [...(level ? [level] : []), ...series];
  }
  if (visual.type === "matrix") return [...visual.category.slice(0, 3), ...visual.series];
  if (visual.type === "table") return visual.category;
  return visual.category.slice(0, 1);
}

/** The values a visual shows now. */
export function shownValues(visual: Visual): Value[] {
  if (visual.type === "slicer" || visual.type === "text") return [];
  const max = WELLS[visual.type].find((well) => well.name === "values")?.max ?? 0;
  const split = visual.series.length > 0 && WELLS[visual.type].some((well) => well.name === "series");
  return visual.values.slice(0, split ? 1 : max);
}

/** What stops a visual from showing data yet, in words, or undefined. */
export function missing(visual: Visual): string | undefined {
  if (visual.type === "text") return undefined;
  if (visual.type === "slicer") return visual.category.length ? undefined : "Drop a field here to filter by it";
  if (visual.type === "table") return visual.category.length || visual.values.length ? undefined : "Drop fields here";
  if (visual.type === "scatter" && visual.values.length < 2) return "Add two values to compare";
  if (!visual.values.length) return "Drop a number here";
  if (visual.type !== "card" && !visual.category.length) return "Drop a field to group by";
  return undefined;
}

export function visualQuery(
  model: Model, visual: Visual, drill: DrillPath, filters: Filter[], measures: Measure[],
): QuerySpec | undefined {
  if (missing(visual) || visual.type === "text") return undefined;
  const dimensions = shownDimensions(visual, drill);
  const first = dimensions[0];
  const ordered = first !== undefined && findColumn(model, first.table, first.column)?.type !== "text";
  const automatic = ordered || visual.type === "table" || visual.type === "matrix" || visual.type === "slicer" ? "category" : "value_desc";
  const canLimit = visual.topN !== undefined && isChart(visual.type) && dimensions.length === 1;
  return {
    dimensions,
    values: shownValues(visual),
    filters: activeFilters([...visual.filters, ...drill, ...filters]),
    measures: usedMeasures(visual, measures),
    sort: visual.sort === "auto" || visual.type === "card" || visual.type === "slicer" ? automatic : visual.sort,
    limit: canLimit ? visual.topN! : visual.type === "table" || visual.type === "slicer" ? 500 : 3000,
  };
}

/** Leaves out measures the visual can't depend on, so editing another measure doesn't reload it. */
function usedMeasures(visual: Visual, measures: Measure[]): Measure[] {
  const wanted = shownValues(visual).flatMap((value) => (value.type === "measure" ? [value.id] : []));
  const used = new Set<string>();
  for (let id = wanted.pop(); id !== undefined; id = wanted.pop()) {
    const measure = measures.find((item) => item.id === id);
    if (!measure || used.has(measure.id)) continue;
    used.add(measure.id);
    for (const [, name] of measure.formula.matchAll(/\[([^\]]+)\]/g)) {
      const other = measures.find((item) => item.name.trim().toLowerCase() === name!.trim().toLowerCase());
      if (other) wanted.push(other.id);
    }
  }
  return measures.filter((measure) => used.has(measure.id));
}

/** A name inside a sentence: "Net sales" becomes "net sales", but "VAT" and "Q1" stay as they are. */
export const inSentence = (label: string) => label.replace(/^\p{Lu}\p{Ll}*(?=[\s-]|$)/u, (word) => word.toLowerCase());

const AGG_LABELS = { sum: "Total", avg: "Average", min: "Lowest", max: "Highest", count: "Count of", count_distinct: "Unique" } as const;

export function valueLabel(model: Model, measures: Measure[], value: Value): string {
  if (value.type === "measure") return measures.find((item) => item.id === value.id)?.name ?? "Deleted measure";
  const table = findTable(model, value.table);
  if (value.column === "*") return `Number of ${inSentence(table?.label ?? value.table)}`;
  const column = findColumn(model, value.table, value.column)?.label ?? value.column;
  return `${AGG_LABELS[value.agg]} ${inSentence(column)}`;
}

export const dimensionLabel = (model: Model, field: Dimension) =>
  findColumn(model, field.table, field.column)?.label ?? field.column;

export function visualTitle(model: Model, measures: Measure[], visual: Visual, drill: DrillPath = []): string {
  if (visual.title) return visual.title;
  const values = shownValues(visual).map((value) => valueLabel(model, measures, value));
  if (visual.type === "card") return values[0] ?? "Card";
  const fields = shownDimensions(visual, drill).map((field) => {
    const label = dimensionLabel(model, field);
    if (!field.grain || visual.type === "slicer") return label;
    return field.grain === "month_name" ? "month of the year" : field.grain;
  });
  if (!values.length) return fields.join(", ") || "New visual";
  return fields.length ? `${values.join(", ")} by ${fields.map(inSentence).join(" and ")}` : values.join(", ");
}
