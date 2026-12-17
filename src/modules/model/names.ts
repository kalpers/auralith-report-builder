import { findTable, humanize, type Model, type ModelTable } from "./types";

/** What an administrator says about a table, or about one of its columns. Empty texts mean "nothing said". */
export type FieldName = {
  table: string;
  /** Empty: the table itself. */
  column: string | null;
  label: string;
  description: string;
  hidden: boolean;
};

const keyOf = (table: string, column: string | null) => JSON.stringify([table, column]);

/** The later of two names for the same field counts. */
export const mergeNames = (...lists: FieldName[][]): FieldName[] => [
  ...new Map(lists.flat().map((item) => [keyOf(item.table, item.column), item])).values(),
];

/**
 * The model with the names people see. Only labels change: reports, formulas and SQL go on using the names
 * in the database, so a new name never breaks a report. Names of fields that are gone are left out.
 */
export function withNames(model: Model, names: FieldName[]): Model {
  if (!names.length) return model;
  const given = new Map(names.map((item) => [keyOf(item.table, item.column), item]));
  const named = <Item extends { label: string }>(item: Item, name: FieldName | undefined): Item =>
    name
      ? { ...item, ...(name.label && { label: name.label }), ...(name.description && { description: name.description }), ...(name.hidden && { hidden: true }) }
      : item;
  return {
    ...model,
    tables: model.tables.map((table) =>
      named({ ...table, columns: table.columns.map((column) => named(column, given.get(keyOf(table.key, column.name)))) }, given.get(keyOf(table.key, null))),
    ),
  };
}

type Labelled = { name: string; label: string; hidden?: boolean };

/** Why these changes can't be saved, or undefined. `model` already has them. */
export function nameProblem(model: Model, changes: Pick<FieldName, "table" | "column">[]): string | undefined {
  for (const { table: key, column } of changes) {
    const table = findTable(model, key);
    const item: Labelled | undefined = column === null ? table : table?.columns.find((other) => other.name === column);
    if (!table || !item) return `The database has no ${column === null ? key : `${key}.${column}`} that can be read. Reload the page.`;
    if (item.hidden) continue;
    const others: Labelled[] = column === null ? model.tables : table.columns;
    // Names that the database itself makes alike are not this person's doing.
    const renamed = (other: Labelled) => other.label !== humanize(other.name);
    const twin = others.find(
      (other) => other !== item && !other.hidden && other.label.toLowerCase() === item.label.toLowerCase() && (renamed(other) || renamed(item)),
    );
    if (twin) {
      const written = (other: Labelled) => (column === null ? (other as ModelTable).key : other.name);
      return `${written(item)} and ${written(twin)} would both be called "${item.label}"${column === null ? "" : ` in ${table.label}`}. Give one another name, or hide one.`;
    }
  }
  return undefined;
}
