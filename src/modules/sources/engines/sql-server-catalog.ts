import type { Catalog } from "@/modules/model/links";
import type { ColumnType } from "@/modules/model/types";

import { catalogFrom, type Found } from "./catalog";
import type { Read } from "./database";

const TYPES: Record<string, ColumnType> = {
  bit: "boolean",
  date: "date", datetime: "date", datetime2: "date", smalldatetime: "date", datetimeoffset: "date",
  tinyint: "number", smallint: "number", int: "number", bigint: "number", decimal: "number", numeric: "number",
  money: "number", smallmoney: "number", float: "number", real: "number",
  char: "text", varchar: "text", nchar: "text", nvarchar: "text",
};
/** Whole numbers and money are exact too. See `storage` in the dialect. */
const EXACT = new Set(["tinyint", "smallint", "int", "bigint", "decimal", "numeric", "money", "smallmoney"]);
const STORED_AS: Record<string, string> = { char: "char", nchar: "char", datetimeoffset: "datetimeoffset", binary: "binary", varbinary: "binary", timestamp: "binary" };

type Column = { type: string; digits: number; decimals: number; collation: string | null; usual: string };

/**
 * A name for the type that is the same only when two columns compare in one way. The older collations, which
 * start with SQL_, compare varchar by other rules than nvarchar.
 */
function nativeName({ type, digits, decimals, collation, usual }: Column): string {
  if (collation) return collation === usual ? type : `${type} (${collation})`;
  return EXACT.has(type) ? `${type}${type === "decimal" || type === "numeric" ? `(${digits},${decimals})` : ""}` : type;
}
function groupOf({ type, decimals, collation }: Column): string | undefined {
  if (collation) return `${collation.startsWith("SQL_") ? type.replace(/^(n?)(var)?char$/, "$1char") : "text"} ${collation}`;
  return EXACT.has(type) ? `number with ${decimals} decimals` : undefined;
}

const COLUMNS = `
select s.name, o.name, c.name, coalesce(b.name, t.name), cast(c.precision as int), cast(c.scale as int), c.collation_name,
       cast(databasepropertyex(db_name(), 'Collation') as nvarchar(128))
from sys.objects o
join sys.schemas s on s.schema_id = o.schema_id
join sys.columns c on c.object_id = o.object_id
join sys.types t on t.user_type_id = c.user_type_id
left join sys.types b on b.user_type_id = t.system_type_id and t.is_user_defined = 1 and t.is_assembly_type = 0
where o.type in ('U', 'V') and o.is_ms_shipped = 0
  and has_perms_by_name(quotename(s.name) + '.' + quotename(o.name), 'OBJECT', 'SELECT', quotename(c.name), 'COLUMN') = 1
order by s.name, o.name, c.column_id`;

// A key that is turned off doesn't keep anything unique, and neither does a foreign key that points at one.
const KEYS = `
select 'p', i.object_id, i.index_id, s.name + '.' + o.name, null, c.name, null
from sys.indexes i
join sys.objects o on o.object_id = i.object_id and o.is_ms_shipped = 0
join sys.schemas s on s.schema_id = o.schema_id
join sys.index_columns x on x.object_id = i.object_id and x.index_id = i.index_id and x.key_ordinal > 0
join sys.columns c on c.object_id = x.object_id and c.column_id = x.column_id
where i.is_primary_key = 1
union all
select 'f', k.object_id, x.constraint_column_id, s.name + '.' + o.name, rs.name + '.' + r.name, c.name, rc.name
from sys.foreign_keys k
join sys.objects o on o.object_id = k.parent_object_id
join sys.schemas s on s.schema_id = o.schema_id
join sys.objects r on r.object_id = k.referenced_object_id
join sys.schemas rs on rs.schema_id = r.schema_id
join sys.indexes i on i.object_id = k.referenced_object_id and i.index_id = k.key_index_id and i.is_disabled = 0
join sys.foreign_key_columns x on x.constraint_object_id = k.object_id
join sys.columns c on c.object_id = x.parent_object_id and c.column_id = x.parent_column_id
join sys.columns rc on rc.object_id = x.referenced_object_id and rc.column_id = x.referenced_column_id
order by 4, 5, 2, 3`;

const UNIQUE = `
select i.object_id, i.index_id, s.name + '.' + o.name, c.name
from sys.indexes i
join sys.objects o on o.object_id = i.object_id and o.is_ms_shipped = 0
join sys.schemas s on s.schema_id = o.schema_id
join sys.index_columns x on x.object_id = i.object_id and x.index_id = i.index_id and x.key_ordinal > 0
join sys.columns c on c.object_id = x.object_id and c.column_id = x.column_id
where i.is_unique = 1 and i.is_disabled = 0 and i.has_filter = 0 and i.is_hypothetical = 0
order by 1, 2, x.key_ordinal`;

/** Reads tables, views, columns, keys, and what is sure to be unique. Only shows what this user may read. */
export async function readSqlServerCatalog(read: Read): Promise<Catalog> {
  const [columns, keyRows, uniqueRows] = (await Promise.all([read(COLUMNS), read(KEYS), read(UNIQUE)])) as [
    [string, string, string, string, number, number, string | null, string][],
    ["p" | "f", number, number, string, string | null, string, string | null][],
    [number, number, string, string][],
  ];

  const alike: Found["alike"] = {};
  const found: Found["columns"] = columns.map(([schema, table, column, name, digits, decimals, collation, usual]) => {
    const details = { type: name, digits, decimals, collation, usual };
    const native = nativeName(details);
    const group = groupOf(details);
    if (group) alike[native] = group;
    const storage = EXACT.has(name) ? `decimal(${digits},${decimals})` : STORED_AS[name];
    return { schema, table, column, type: TYPES[name] ?? "other", native, ...(storage && { storage }) };
  });

  const keys = new Map<string, Found["keys"][number]>();
  for (const [kind, id, , from, to, ours, theirs] of keyRows) {
    const key = keys.get(`${kind}${id}`) ?? { kind, from, to, from_columns: [], to_columns: to === null ? null : [] };
    key.from_columns.push(ours);
    if (theirs !== null) key.to_columns?.push(theirs);
    keys.set(`${kind}${id}`, key);
  }
  const unique = new Map<string, Found["unique"][number]>();
  for (const [table, index, name, column] of uniqueRows) {
    const id = `${table} ${index}`;
    unique.set(id, { table: name, columns: [...(unique.get(id)?.columns ?? []), column] });
  }
  return catalogFrom({ columns: found, keys: [...keys.values()], unique: [...unique.values()], alike });
}
