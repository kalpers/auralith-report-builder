import type { Model, Relationship } from "./types";

/** What a database says about itself. Only the model leaves the server. */
export type Catalog = {
  model: Model;
  /** PostgreSQL's own name for the type of each column, by table. */
  types: Map<string, Map<string, string>>;
  /** Columns the database keeps unique. */
  unique: { table: string; columns: string[] }[];
};

/** A link between tables that an administrator added, because no foreign key says it. */
export type TableLink = { id: string; from: string; to: string; columns: [string, string][] };

/**
 * Types in one group are equal exactly when their values are. Others only match their own kind: a comparison
 * that rounds or ignores spaces could match two rows that are each unique.
 */
const GROUPS: Record<string, string> = { int2: "number", int4: "number", int8: "number", numeric: "number", text: "text", varchar: "text" };

/** Why a link can't be used in this database, or undefined when it can. */
export function linkProblem({ types }: Catalog, { from, to, columns }: Omit<TableLink, "id">): string | undefined {
  if (from === to) return "A table can't be linked to itself.";
  for (const [ours, theirs] of columns) {
    const [a, b] = [types.get(from)?.get(ours), types.get(to)?.get(theirs)];
    if (!a || !b) return `The database has no ${a ? `${to}.${theirs}` : `${from}.${ours}`} that can be read.`;
    if ((GROUPS[a] ?? a) !== (GROUPS[b] ?? b)) return `${from}.${ours} and ${to}.${theirs} hold different kinds of values (${a} and ${b}), so they can't be matched.`;
  }
  return undefined;
}

export function asRelationship({ unique }: Catalog, { id, from, to, columns }: TableLink): Relationship {
  const matched = columns.map(([, name]) => name);
  // Unique on some of the columns means unique on all of them.
  const sure = unique.some((index) => index.table === to && index.columns.every((name) => matched.includes(name)));
  return { from, to, columns, link: { id, unique: sure } };
}

/** The model with the added links, oldest first. Links that no longer fit the database are left out. */
export function withLinks(catalog: Catalog, links: TableLink[]): Model {
  const fitting = links.filter((link) => !linkProblem(catalog, link)).map((link) => asRelationship(catalog, link));
  return { ...catalog.model, relationships: [...catalog.model.relationships, ...fitting] };
}
