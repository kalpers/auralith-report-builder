import type { Catalog } from "@/modules/model/links";
import type { ColumnType } from "@/modules/model/types";

import { catalogFrom, type Found } from "./catalog";

/** Runs a query. Gives each row by the names of its columns, in small letters. */
export type ReadNamed = (text: string) => Promise<Record<string, unknown>[]>;

const TYPES: Record<string, ColumnType> = {
  BOOLEAN: "boolean", DATE: "date", TIMESTAMP_NTZ: "date", TIMESTAMP_LTZ: "date", TIMESTAMP_TZ: "date",
  NUMBER: "number", FLOAT: "number", DECFLOAT: "number", TEXT: "text",
};

const UNKNOWN_COMMAND = "001003";

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Reads tables, views, columns and keys. Snowflake doesn't enforce keys, so nothing here is sure to be unique. */
export async function readSnowflakeCatalog(read: ReadNamed, database: string): Promise<Catalog> {
  const place = quote(database);
  const [columns, primary, foreign] = await Promise.all([
    read(`
      select table_schema, table_name, column_name, data_type, numeric_precision, numeric_scale, collation_name
      from information_schema.columns
      where table_schema <> 'INFORMATION_SCHEMA'
      order by table_schema, table_name, ordinal_position`),
    read(`show primary keys in database ${place}`),
    // Snowflake's own drivers use this command, but its documentation doesn't describe it. Without it, tables
    // can still be linked by hand.
    read(`show imported keys in database ${place}`).catch((error: unknown) => {
      if ((error as { code?: string }).code === UNKNOWN_COMMAND) return [];
      throw error;
    }),
  ]);

  const alike: Found["alike"] = {};
  const found: Found["columns"] = columns.map((row) => {
    const type = String(row.data_type);
    const size = `${Number(row.numeric_precision)},${Number(row.numeric_scale)}`;
    const collated = type === "TEXT" && row.collation_name ? String(row.collation_name) : "";
    const native = type === "NUMBER" ? `NUMBER(${size})` : collated ? `TEXT (${collated})` : type;
    if (type === "NUMBER") alike[native] = `number with ${Number(row.numeric_scale)} decimals`;
    const storage = type === "NUMBER" ? `decimal(${size})` : collated ? "collated" : /^TIMESTAMP_L?TZ$/.test(type) ? "zoned" : undefined;
    return {
      schema: String(row.table_schema), table: String(row.table_name), column: String(row.column_name),
      type: TYPES[type] ?? "other", native, ...(storage && { storage }),
    };
  });

  const inOrder = (rows: Record<string, unknown>[]) => [...rows].sort((a, b) => Number(a.key_sequence) - Number(b.key_sequence));
  const keys = new Map<string, Found["keys"][number]>();
  for (const row of inOrder(primary)) {
    const from = `${String(row.schema_name)}.${String(row.table_name)}`;
    const key = keys.get(from) ?? { kind: "p", from, to: null, from_columns: [], to_columns: null };
    key.from_columns.push(String(row.column_name));
    keys.set(from, key);
  }
  for (const row of inOrder(foreign)) {
    // A key can point at another database, which this report can't read.
    if (row.pk_database_name !== row.fk_database_name) continue;
    const from = `${String(row.fk_schema_name)}.${String(row.fk_table_name)}`;
    const to = `${String(row.pk_schema_name)}.${String(row.pk_table_name)}`;
    const name = JSON.stringify([from, to, row.fk_name]);
    const key = keys.get(name) ?? { kind: "f", from, to, from_columns: [], to_columns: [] };
    key.from_columns.push(String(row.fk_column_name));
    key.to_columns!.push(String(row.pk_column_name));
    keys.set(name, key);
  }
  const sorted = [...keys.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, key]) => key);
  return catalogFrom({ columns: found, keys: sorted, unique: [], alike, keysMayRepeat: true });
}
