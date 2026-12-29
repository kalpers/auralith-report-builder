import { isDeepStrictEqual } from "node:util";

import { HttpError } from "@/http/errors";
import type { Model } from "@/modules/model/types";
import { activeFilters, filtersIn, isGroup } from "@/modules/reports/build";
import { definitionSchema, type Condition, type Dimension, type Measure, type ReportDefinition, type VisualSource, type Value, type Visual } from "@/modules/reports/definition";

type Asked = { dimensions: Dimension[]; values: Value[]; filters: Condition[] };

const same = (a: Dimension, b: Dimension) => a.table === b.table && a.column === b.column && (a.grain ?? "day") === (b.grain ?? "day");

/** The fields a visual shows. Slicers always offer single days. */
const fieldsOf = (visual: Visual): Dimension[] => {
  const fields = [...visual.category, ...visual.series];
  return visual.type === "slicer" ? fields.map((field) => (field.grain ? { ...field, grain: "day" } : field)) : fields;
};

const refuse = () => new HttpError(403, "This isn't part of the report that was shared with you. If the report just changed, reload the page.");

/**
 * Keeps someone who can only view a report inside it. They may ask for the fields and values of one saved
 * visual, and narrow them by fields on the same page. The saved filters and groups always apply, a group that
 * isn't saved is refused, and the measures are
 * the saved ones whatever the browser sends.
 */
export function limitToReport(saved: ReportDefinition, source: VisualSource, asked: Asked): { filters: Condition[]; measures: Measure[]; fields: Dimension[] } {
  const definition = definitionSchema.parse(saved);
  const page = definition.pages.find((item) => item.id === source.pageId);
  const visual = page?.visuals.find((item) => item.id === source.visualId);
  if (!page || !visual) throw refuse();

  const shown = fieldsOf(visual);
  const onPage = page.visuals.flatMap(fieldsOf);
  const required = activeFilters([...page.filters, ...visual.filters]);
  const extra = asked.filters.filter((filter) => !required.some((item) => isDeepStrictEqual(item, filter)));
  const allowed =
    asked.dimensions.every((field) => shown.some((item) => same(item, field))) &&
    asked.values.every((value) => visual.values.some((item) => isDeepStrictEqual(item, value))) &&
    extra.every((filter) => !isGroup(filter) && onPage.some((item) => same(item, filter.field)));
  if (!allowed) throw refuse();
  return { filters: [...required, ...extra], measures: definition.measures, fields: onPage };
}

/** The model with only the fields a report uses, so a viewer doesn't learn what else is in the database. Descriptions are for builders. */
export function modelForReport(model: Model, definition: ReportDefinition): Model {
  const used = new Set<string>();
  const add = (table: string, column: string) => used.add(JSON.stringify([table, column]));
  for (const page of definition.pages) {
    for (const filter of filtersIn(page.filters)) add(filter.field.table, filter.field.column);
    for (const visual of page.visuals) {
      for (const field of [...visual.category, ...visual.series, ...filtersIn(visual.filters).map((filter) => filter.field)]) add(field.table, field.column);
      for (const value of visual.values) if (value.type === "column") add(value.table, value.column);
    }
  }
  const tables = model.tables
    .map(({ key, schema, name, label, columns }) => ({
      key, schema, name, label,
      columns: columns
        .filter((column) => used.has(JSON.stringify([key, column.name])))
        .map((column) => ({ name: column.name, label: column.label, type: column.type, isKey: column.isKey })),
    }))
    .filter((table) => table.columns.length > 0 || used.has(JSON.stringify([table.key, "*"])));
  return { tables, relationships: [] };
}
