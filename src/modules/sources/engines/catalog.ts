import type { Catalog } from "@/modules/model/links";
import { humanize, type ColumnType, type ModelTable, type Relationship } from "@/modules/model/types";

/** What each kind of database is asked for, in the order people should see it. */
export type Found = {
  /** `native` is the database's own name for the type, with its collation when that changes what is equal. */
  columns: { schema: string; table: string; column: string; type: ColumnType; native: string; storage?: string }[];
  /** Primary and foreign keys. Tables with their schema, such as sales.orders. */
  keys: { kind: "p" | "f"; from: string; to: string | null; from_columns: string[]; to_columns: string[] | null }[];
  unique: Catalog["unique"];
  alike: Catalog["alike"];
  /** The database accepts rows that break its own keys. */
  keysMayRepeat?: true;
};

export function catalogFrom({ columns, keys, unique, alike, keysMayRepeat }: Found): Catalog {
  const foreign = new Set<string>();
  const primary = new Set<string>();
  for (const key of keys) {
    for (const column of key.from_columns) (key.kind === "f" ? foreign : primary).add(`${key.from}.${column}`);
  }

  const tables = new Map<string, ModelTable>();
  const types: Catalog["types"] = new Map();
  for (const { schema, table: name, column, type, native, storage } of columns) {
    const key = `${schema}.${name}`;
    let table = tables.get(key);
    if (!table) tables.set(key, (table = { key, schema, name, label: humanize(name), columns: [] }));
    if (!types.has(key)) types.set(key, new Map());
    types.get(key)!.set(column, native);
    const path = `${key}.${column}`;
    table.columns.push({
      name: column,
      label: humanize(column),
      type,
      ...(storage && { storage }),
      isKey: foreign.has(path) || (primary.has(path) && (type === "number" || type === "other")),
    });
  }

  const relationships: Relationship[] = [];
  for (const key of keys) {
    if (key.kind !== "f" || !key.to || !key.to_columns || key.to === key.from) continue;
    const readable = (table: string, names: string[]) =>
      names.every((name) => tables.get(table)?.columns.some((column) => column.name === name));
    if (!readable(key.from, key.from_columns) || !readable(key.to, key.to_columns)) continue;
    relationships.push({
      from: key.from,
      to: key.to,
      columns: key.from_columns.map((column, i) => [column, key.to_columns![i]!]),
      ...(keysMayRepeat && { mayRepeat: true }),
    });
  }
  return { model: { tables: [...tables.values()], relationships }, types, alike, unique };
}
