export type ColumnType = "text" | "number" | "date" | "boolean" | "other";

/** What an administrator added to a table or column. */
type Notes = {
  description?: string;
  /** Not offered when people choose fields. Reports that use it go on working, so it keeps nothing secret. */
  hidden?: boolean;
};

export type ModelColumn = Notes & {
  /** In the database. Reports, formulas and SQL use this one. */
  name: string;
  /** For people. */
  label: string;
  type: ColumnType;
  /** How the database stores it, for databases whose SQL depends on that. Only their dialect reads it. */
  storage?: string;
  /** An ID used to join tables. The field list hides these at first. */
  isKey: boolean;
};

export type ModelTable = Notes & { key: string; schema: string; name: string; label: string; columns: ModelColumn[] };

/** Many rows of `from` match one row of `to`, so joining this way never repeats a row. */
export type Relationship = {
  from: string;
  to: string;
  columns: [string, string][];
  /**
   * Set when an administrator added it. Without `unique`, each query checks that `to` has no repeated rows.
   * With `ignoreEmpty`, empty text never matches, as a blank never does. Then it may repeat as well.
   */
  link?: { id: string; unique: boolean; ignoreEmpty: boolean };
  /** Set for a foreign key in a database that doesn't enforce keys. Each query checks `to` here as well. */
  mayRepeat?: true;
};

/** Foreign keys come first, then the added links, oldest first. */
export type Model = { tables: ModelTable[]; relationships: Relationship[] };

export function humanize(name: string) {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\s]+/g, " ").trim().toLowerCase();
  return (words.charAt(0).toUpperCase() + words.slice(1)).replace(/\bid\b/gi, "ID") || name;
}

export const findTable = (model: Model, key: string) => model.tables.find((table) => table.key === key);

export const findColumn = (model: Model, table: string, column: string) =>
  findTable(model, table)?.columns.find((item) => item.name === column);

/** The tables and columns to choose from. Anything that looks up or joins a field needs the whole model instead. */
export const offeredTables = (model: Model): ModelTable[] =>
  model.tables.filter((table) => !table.hidden).map((table) => ({ ...table, columns: table.columns.filter((column) => !column.hidden) }));

/**
 * Every table that can be joined from `base` without repeating its rows, and the joins that get there.
 * An added link is only followed where foreign keys and older links don't lead, so adding one never
 * changes how the tables of an existing report are joined.
 */
export function reachableFrom(model: Model, base: string): Map<string, Relationship[]> {
  const paths = new Map<string, Relationship[]>();
  const reach = (start: string, path: Relationship[]) => {
    paths.set(start, path);
    const queue = [start];
    for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
      for (const edge of model.relationships) {
        if (edge.link || edge.from !== current || paths.has(edge.to)) continue;
        paths.set(edge.to, [...paths.get(current)!, edge]);
        queue.push(edge.to);
      }
    }
  };
  reach(base, []);
  for (;;) {
    const next = model.relationships.find((edge) => edge.link && paths.has(edge.from) && !paths.has(edge.to));
    if (!next) return paths;
    reach(next.to, [...paths.get(next.from)!, next]);
  }
}

/** The first of `tables` that can reach all of `wanted`. One that could before a link was added stays the choice after it. */
export function findBase(model: Model, tables: string[], wanted: string[]): string | undefined {
  const keys = model.relationships.filter((edge) => !edge.link).length;
  for (let count = keys; count <= model.relationships.length; count++) {
    const older = { ...model, relationships: model.relationships.slice(0, count) };
    const base = tables.find((table) => {
      const reach = reachableFrom(older, table);
      return wanted.every((other) => reach.has(other));
    });
    if (base !== undefined) return base;
  }
  return undefined;
}
