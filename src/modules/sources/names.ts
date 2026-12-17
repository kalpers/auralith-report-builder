import { and, eq, isNull, sql } from "drizzle-orm";

import { appDb } from "@/db";
import { fieldNames } from "@/db/schema";
import { introspect } from "@/modules/model/introspect";
import { mergeNames, nameProblem, withNames, type FieldName } from "@/modules/model/names";
import { findColumn, findTable, humanize, type Model, type ModelTable } from "@/modules/model/types";
import { ReportError } from "@/modules/query/formula";

import type { FieldNamesInput } from "./rules";
import { openSource } from "./sources";

const ofSource = (sourceId: string | null) => (sourceId === null ? isNull(fieldNames.dataSourceId) : eq(fieldNames.dataSourceId, sourceId));

/** The names given to the fields of a database. Empty: the one in .env. */
export async function listNames(sourceId: string | null): Promise<FieldName[]> {
  const { tableKey: table, columnName: column, label, description, hidden } = fieldNames;
  return appDb().select({ table, column, label, description, hidden }).from(fieldNames).where(ofSource(sourceId));
}

/** A name that says the same as the database isn't kept, so it follows the database later. */
function tidy(model: Model, item: FieldName): FieldName {
  const found = item.column === null ? findTable(model, item.table) : findColumn(model, item.table, item.column);
  return found && humanize(found.name) === item.label ? { ...item, label: "" } : item;
}

/** Saves changed names and leaves the others alone. Returns the tables as people see them now. */
export async function saveNames({ dataSourceId, fields }: FieldNamesInput): Promise<{ tables: ModelTable[] }> {
  const [{ model }, saved] = await Promise.all([introspect(await openSource(dataSourceId)), listNames(dataSourceId)]);
  const changes = mergeNames(fields).map((item) => tidy(model, item));
  const named = withNames(model, mergeNames(saved, changes));
  const problem = nameProblem(named, changes);
  if (problem) throw new ReportError(problem);
  await appDb().transaction(async (tx) => {
    await tx
      .insert(fieldNames)
      .values(changes.map(({ table, column, ...rest }) => ({ dataSourceId, tableKey: table, columnName: column, ...rest })))
      .onConflictDoUpdate({
        target: [fieldNames.dataSourceId, fieldNames.tableKey, fieldNames.columnName],
        set: { label: sql`excluded.label`, description: sql`excluded.description`, hidden: sql`excluded.hidden` },
      });
    await tx.delete(fieldNames).where(and(ofSource(dataSourceId), eq(fieldNames.label, ""), eq(fieldNames.description, ""), eq(fieldNames.hidden, false)));
  });
  return { tables: named.tables };
}
