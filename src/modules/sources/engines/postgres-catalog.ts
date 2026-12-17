import type { Sql } from "postgres";

import type { Catalog } from "@/modules/model/links";
import { humanize, type ColumnType, type ModelTable, type Relationship } from "@/modules/model/types";

const ALIKE = { int2: "number", int4: "number", int8: "number", numeric: "number", text: "text", varchar: "text" };

function columnType(category: string, type: string): ColumnType {
  if (type === "date" || type === "timestamp" || type === "timestamptz") return "date";
  if (category === "B") return "boolean";
  if (category === "N" && !type.startsWith("reg") && type !== "oid" && type !== "money") return "number";
  if (category === "S" || category === "E") return "text";
  return "other";
}

/** Reads the database's own catalog: tables, views, columns, foreign keys, and what is sure to be unique. */
export async function readCatalog(sql: Sql): Promise<Catalog> {
  const [columns, keys, indexes] = await Promise.all([
    sql<{ schema: string; table: string; column: string; type: string; category: string; collation: string | null }[]>`
      select n.nspname as schema, c.relname as table, a.attname as column,
             coalesce(b.typname, t.typname) as type, t.typcategory as category,
             case when not l.collisdeterministic then l.collname end as collation
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      join pg_type t on t.oid = a.atttypid
      left join pg_type b on b.oid = t.typbasetype and t.typtype = 'd'
      left join pg_collation l on l.oid = a.attcollation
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
    // Not those on part of the rows, checked only at the end of a transaction, or blind to the rows of child tables.
    sql<{ table: string; columns: string[] }[]>`
      select n.nspname || '.' || c.relname as "table",
             (select array_agg(a.attname::text) from unnest(i.indkey::int2[]) with ordinality u(num, at)
              join pg_attribute a on a.attrelid = c.oid and a.attnum = u.num where u.at <= i.indnkeyatts) as columns
      from pg_index i
      join pg_class c on c.oid = i.indrelid
      join pg_namespace n on n.oid = c.relnamespace
      where i.indisunique and i.indisvalid and i.indimmediate and i.indpred is null and i.indexprs is null
        and not (c.relkind = 'r' and c.relhassubclass)
        and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'`,
  ]);

  const foreign = new Set<string>();
  const primary = new Set<string>();
  for (const key of keys) {
    for (const column of key.from_columns) (key.kind === "f" ? foreign : primary).add(`${key.from}.${column}`);
  }

  const tables = new Map<string, ModelTable>();
  const types: Catalog["types"] = new Map();
  for (const row of columns) {
    const key = `${row.schema}.${row.table}`;
    let table = tables.get(key);
    if (!table) tables.set(key, (table = { key, schema: row.schema, name: row.table, label: humanize(row.table), columns: [] }));
    if (!types.has(key)) types.set(key, new Map());
    types.get(key)!.set(row.column, row.collation ? `${row.type} (${row.collation})` : row.type);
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
  return { model: { tables: [...tables.values()], relationships }, types, alike: ALIKE, unique: indexes };
}
