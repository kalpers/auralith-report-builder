import { z } from "zod";

import { findColumn, offeredTables, reachableFrom } from "@/modules/model/types";
import { conditionSchema, dimensionSchema, maxAgeSchema, measureSchema, sourceSchema, valueSchema, type Condition, type Dimension, type Grain } from "@/modules/reports/definition";

import { valueExpression } from "./compile";
import { aggregates, baseTable, isAdditive, ReportError } from "./formula";
import { getModel, runQuery } from "./run";

export const explainSchema = z.object({
  value: valueSchema,
  field: dimensionSchema,
  period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  filters: z.array(conditionSchema).max(80),
  measures: z.array(measureSchema).max(200),
  source: sourceSchema,
  maxAge: maxAgeSchema,
});

export type DriverItem = { value: string | null; previous: number; current: number; change: number };
export type Driver = { field: Dimension; items: DriverItem[] };
export type Explanation = { period: string; previousPeriod: string; previous: number; current: number; drivers: Driver[]; /** When the oldest of its numbers were read. */ readAt: string };

const MOST_FIELDS = 16;
const MOST_ITEMS = 60;

export function previousPeriod(period: string, grain: Grain): string {
  const date = new Date(`${period}T00:00:00Z`);
  if (grain === "year") date.setUTCFullYear(date.getUTCFullYear() - 1);
  else if (grain === "quarter") date.setUTCMonth(date.getUTCMonth() - 3);
  else if (grain === "month") date.setUTCMonth(date.getUTCMonth() - 1);
  else if (grain === "week") date.setUTCDate(date.getUTCDate() - 7);
  else if (grain === "day") date.setUTCDate(date.getUTCDate() - 1);
  else throw new ReportError("Choose a point in time, such as a month, to explain.");
  return date.toISOString().slice(0, 10);
}

/**
 * How unevenly a change is spread over a field's items. 0 means each item moved in step with its size,
 * so the field explains nothing. Only the three largest surprises count, so long lists gain no advantage.
 */
export function unevenness(items: DriverItem[]): number {
  const before = items.reduce((sum, item) => sum + item.previous, 0);
  const change = items.reduce((sum, item) => sum + item.change, 0);
  return items
    .map((item) => Math.abs(item.change - (before ? (item.previous / before) * change : 0)))
    .sort((a, b) => b - a)
    .slice(0, 3)
    .reduce((sum, surprise) => sum + surprise, 0);
}

export type ExplainInput = Omit<z.infer<typeof explainSchema>, "source">;

/** Finds which fields best account for a value's change since the period before. `allowed` limits the fields it may name. */
export async function explain(person: { id: string }, sourceId: string | null, input: ExplainInput, allowed?: Dimension[]): Promise<Explanation> {
  const model = await getModel(sourceId);
  const { value, field, period, measures, maxAge } = input;
  const expression = valueExpression(model, { measures }, value);
  if (!isAdditive(expression)) {
    throw new ReportError("Only totals can be explained: sums and row counts. The parts of an average or ratio don't add up to the whole.");
  }
  if (findColumn(model, field.table, field.column)?.type !== "date") throw new ReportError("Choose a point in time, such as a month, to explain.");

  const before = previousPeriod(period, field.grain ?? "day");
  const filters: Condition[] = [...input.filters, { field, test: { op: "in", values: [before, period] } }];
  const reaches = aggregates(expression).map((aggregate) => reachableFrom(model, baseTable(model, aggregate)));
  const candidates = offeredTables(model)
    .filter((table) => table.key !== field.table && reaches.every((reach) => reach.has(table.key)))
    .flatMap((table) =>
      table.columns
        .filter((column) => !column.isKey && (column.type === "text" || column.type === "boolean"))
        .map((column): Dimension => ({ table: table.key, column: column.name })),
    )
    .filter((item) => !allowed || allowed.some((other) => other.table === item.table && other.column === item.column))
    .slice(0, MOST_FIELDS);

  const query = (dimensions: Dimension[]) =>
    runQuery(person, sourceId, { dimensions, values: [value], filters, measures, sort: "category", limit: MOST_ITEMS * 2 }, maxAge);
  const [total, ...results] = await Promise.all([query([field]), ...candidates.map((candidate) => query([candidate, field]))]);

  const totalAt = (at: string) => Number(total.rows.find((row) => row[0] === at)?.[1] ?? 0);
  const drivers = results.flatMap((result, i) => {
    const items = new Map<string | null, DriverItem>();
    for (const [name, at, amount] of result.rows) {
      const key = name as string | null;
      const item = items.get(key) ?? { value: key, previous: 0, current: 0, change: 0 };
      item[at === period ? "current" : "previous"] += Number(amount ?? 0);
      item.change = item.current - item.previous;
      items.set(key, item);
    }
    if (result.truncated || items.size < 2 || items.size > MOST_ITEMS) return [];
    return [{ field: candidates[i]!, items: [...items.values()] }];
  });

  return {
    period,
    previousPeriod: before,
    previous: totalAt(before),
    current: totalAt(period),
    readAt: [total, ...results].map((result) => result.readAt).sort()[0]!,
    drivers: drivers
      .sort((a, b) => unevenness(b.items) - unevenness(a.items))
      .slice(0, 4)
      .map((driver) => ({ ...driver, items: driver.items.sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 4) })),
  };
}
