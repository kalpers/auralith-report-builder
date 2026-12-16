import type { Sql } from "postgres";

import { humanize, type ColumnType, type Model, type ModelTable, type Relationship } from "./types";

function columnType(category: string, type: string): ColumnType {
  if (type === "date" || type === "timestamp" || type === "timestamptz") return "date";
  if (category === "B") return "boolean";
  if (category === "N" && !type.startsWith("reg") && type !== "oid" && type !== "money") return "number";
  if (category === "S" || category === "E") return "text";
  return "other";
}

/** Builds the model from the database's own catalog: tables, views, columns and foreign keys. */
export async function introspect(sql: Sql): Promise<Model> {
  const [columns, keys] = await Promise.all([
    sql<{ schema: string; table: string; column: string; type: string; category: string }[]>`
      select n.nspname as schema, c.relname as table, a.attname as column,
             coalesce(b.typname, t.typname) as type, t.typcategory as category
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      join pg_type t on t.oid = a.atttypid
      left join pg_type b on b.oid = t.typbasetype and t.typtype = 'd'
      where c.relkind in ('r', 'p', 'v', 'm', 'f') and not c.relispartition
        and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
        and has_schema_privilege(n.oid, 'USAGE')
        and has_column_privilege(c.oid, a.attnum, 'SELECT')
      order by 1, 2, a.attnum`,
    sql<{ kind: "p" | "f"; from: string; to: string | null; from_columns: string[]; to_columns: string[] | null }[]>`
      select k.contype as kind, n.nspname || '.' || c.relname as "from", fn.nspname || '.' || f.relname as "to",
             (select array_agg(a.attname::text order by u.i) from unnest(k.conkey) with ordinality u(num, i)
              join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.num) as from_columns,
             (select array_agg(a.attname::text order by u.i) from unnest(k.confkey) with ordinality u(num, i)
              join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.num) as to_columns
      from pg_constraint k
      join pg_class c on c.oid = k.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_class f on f.oid = k.confrelid
      left join pg_namespace fn on fn.oid = f.relnamespace
      where k.contype in ('p', 'f') and k.conparentid = 0
      order by 2, 3, k.conname`,
  ]);

  const foreign = new Set<string>();
  const primary = new Set<string>();
  for (const key of keys) {
    for (const column of key.from_columns) (key.kind === "f" ? foreign : primary).add(`${key.from}.${column}`);
  }

  const tables = new Map<string, ModelTable>();
  for (const row of columns) {
    const key = `${row.schema}.${row.table}`;
    let table = tables.get(key);
    if (!table) tables.set(key, (table = { key, schema: row.schema, name: row.table, label: humanize(row.table), columns: [] }));
    const type = columnType(row.category, row.type);
    const path = `${key}.${row.column}`;
    table.columns.push({
      name: row.column,
      label: humanize(row.column),
      type,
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
    });
  }
  return { tables: [...tables.values()], relationships };
}
