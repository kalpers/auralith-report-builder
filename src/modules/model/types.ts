export type ColumnType = "text" | "number" | "date" | "boolean" | "other";

export type ModelColumn = {
  name: string;
  label: string;
  type: ColumnType;
  /** An ID used to join tables. The field list hides these at first. */
  isKey: boolean;
};

export type ModelTable = { key: string; schema: string; name: string; label: string; columns: ModelColumn[] };

/** Many rows of `from` match one row of `to`, so joining this way never repeats a row. */
export type Relationship = { from: string; to: string; columns: [string, string][] };

export type Model = { tables: ModelTable[]; relationships: Relationship[] };

export function humanize(name: string) {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\s]+/g, " ").trim().toLowerCase();
  return (words.charAt(0).toUpperCase() + words.slice(1)).replace(/\bid\b/gi, "ID") || name;
}

export const findTable = (model: Model, key: string) => model.tables.find((table) => table.key === key);

export const findColumn = (model: Model, table: string, column: string) =>
  findTable(model, table)?.columns.find((item) => item.name === column);

/** Every table that can be joined from `base` without repeating its rows, and the joins that get there. */
export function reachableFrom(model: Model, base: string): Map<string, Relationship[]> {
  const paths = new Map<string, Relationship[]>([[base, []]]);
  const queue = [base];
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const edge of model.relationships) {
      if (edge.from !== current || paths.has(edge.to)) continue;
      paths.set(edge.to, [...paths.get(current)!, edge]);
      queue.push(edge.to);
    }
  }
  return paths;
}
