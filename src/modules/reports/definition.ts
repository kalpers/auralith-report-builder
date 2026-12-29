import { z } from "zod";

/** The saved shape of a report. The browser and the server both check it. */

export const GRAINS = ["year", "quarter", "month", "week", "day", "weekday", "month_name"] as const;
export type Grain = (typeof GRAINS)[number];

export const AGGREGATIONS = ["sum", "avg", "min", "max", "count", "count_distinct"] as const;
export type Aggregation = (typeof AGGREGATIONS)[number];

export const VISUAL_TYPES = [
  "column", "bar", "line", "area", "donut", "scatter", "card", "table", "matrix", "slicer", "text",
] as const;
export type VisualType = (typeof VISUAL_TYPES)[number];

export const FORMATS = ["number", "percent", "usd", "eur", "gbp"] as const;
export type Format = (typeof FORMATS)[number];

const id = z.string().min(1).max(64);
const name = z.string().max(200);

export const dimensionSchema = z.object({
  table: name,
  column: name,
  grain: z.enum(GRAINS).optional(),
});
export type Dimension = z.infer<typeof dimensionSchema>;

export const valueSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("column"), table: name, column: name, agg: z.enum(AGGREGATIONS) }),
  z.object({ type: z.literal("measure"), id }),
]);
export type Value = z.infer<typeof valueSchema>;

export const filterSchema = z.object({
  field: dimensionSchema,
  test: z.discriminatedUnion("op", [
    z.object({ op: z.literal("in"), values: z.array(z.string().max(2000).nullable()).max(1000) }),
    z.object({ op: z.literal("not_in"), values: z.array(z.string().max(2000).nullable()).max(1000) }),
    z.object({ op: z.literal("range"), min: z.string().max(40).optional(), max: z.string().max(40).optional() }),
    z.object({ op: z.literal("contains"), text: z.string().max(200) }),
  ]),
});
export type Filter = z.infer<typeof filterSchema>;

/** The most conditions in one list, and in one group. */
export const MOST_FILTERS = 20;

/** Filters where one match is enough. In a list of conditions, all of them have to hold. */
export const anyOfSchema = z.object({ any: z.array(filterSchema).max(MOST_FILTERS) });
export type AnyOf = z.infer<typeof anyOfSchema>;

export const conditionSchema = z.union([filterSchema, anyOfSchema]);
export type Condition = z.infer<typeof conditionSchema>;

export const measureSchema = z.object({
  id,
  name: z.string().trim().min(1).max(80).regex(/^[^[\]]+$/, "Names can't contain square brackets"),
  formula: z.string().max(1000),
  format: z.enum(FORMATS),
});
export type Measure = z.infer<typeof measureSchema>;

/** The most fields one question can be split by. */
export const MOST_DIMENSIONS = 9;

export const SORTS = ["auto", "category", "value_desc", "value_asc"] as const;
export type Sort = (typeof SORTS)[number];

export const visualSchema = z.object({
  id,
  type: z.enum(VISUAL_TYPES),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().min(40).max(5000),
  h: z.number().min(40).max(5000),
  title: name.optional(),
  text: z.string().max(5000).optional(),
  /** Chart axis, table columns, matrix rows, card trend or slicer field. In charts, extra levels are the drill path. */
  category: z.array(dimensionSchema).max(MOST_DIMENSIONS),
  /** Legend, or matrix columns. Charts use only the first. */
  series: z.array(dimensionSchema).max(MOST_DIMENSIONS),
  values: z.array(valueSchema).max(8),
  filters: z.array(conditionSchema).max(MOST_FILTERS),
  sort: z.enum(SORTS),
  topN: z.number().int().min(1).max(1000).optional(),
  stacked: z.boolean(),
  /** How a matrix is drawn. Empty: nested, with its row fields in one column. Flat is called a pivot table in the app. */
  layout: z.enum(["nested", "flat"]).optional(),
  /** For a matrix. Empty: whatever suits its layout. */
  totals: z.boolean().optional(),
  shaded: z.boolean().optional(),
});
export type Visual = z.infer<typeof visualSchema>;

export const pageSchema = z.object({
  id,
  name: z.string().min(1).max(80),
  visuals: z.array(visualSchema).max(60),
  filters: z.array(conditionSchema).max(MOST_FILTERS),
});
export type Page = z.infer<typeof pageSchema>;

export const definitionSchema = z.object({
  version: z.literal(1),
  pages: z.array(pageSchema).min(1).max(30),
  measures: z.array(measureSchema).max(200),
});
export type ReportDefinition = z.infer<typeof definitionSchema>;

export const REPORT_NAME_LENGTH = 120;
export const reportNameSchema = z.string().trim().min(1).max(REPORT_NAME_LENGTH);

export const querySchema = z.object({
  dimensions: z.array(dimensionSchema).max(MOST_DIMENSIONS),
  values: z.array(valueSchema).max(8),
  filters: z.array(conditionSchema).max(80),
  measures: z.array(measureSchema).max(200),
  sort: z.enum(["category", "value_desc", "value_asc"]),
  limit: z.number().int().min(1).max(10_000),
});
export type QuerySpec = z.infer<typeof querySchema>;

/** Not part of the question: how old a kept answer may be, in milliseconds. The browser sends the time since the last refresh. */
export const maxAgeSchema = z.number().int().min(0).optional();

/** Empty: the database in .env. */
export const dataSourceIdSchema = z.uuid().nullable();

/**
 * What a query is for, which also says which database it runs on. Viewers name the saved visual, and may
 * only ask for what it shows. Builders name the database. Answers are kept by this, so it is never left out.
 */
export const sourceSchema = z.union([
  z.object({ reportId: z.uuid(), pageId: id, visualId: id }),
  z.object({ dataSourceId: dataSourceIdSchema }),
], "Reload the page. It doesn't say which database it is for.");
export type VisualSource = { reportId: string; pageId: string; visualId: string };
export type Source = z.infer<typeof sourceSchema>;

/** Report pages are designed at this size and scaled to fit the screen. */
export const PAGE_WIDTH = 1280;
export const PAGE_HEIGHT = 720;

export const newId = () => crypto.randomUUID().slice(0, 8);

export const emptyPage = (pageName: string): Page => ({ id: newId(), name: pageName, visuals: [], filters: [] });

export const emptyDefinition = (): ReportDefinition => ({ version: 1, pages: [emptyPage("Page 1")], measures: [] });
