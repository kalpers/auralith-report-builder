import { withLinks, type Catalog } from "@/modules/model/links";
import { withNames } from "@/modules/model/names";
import type { Model } from "@/modules/model/types";
import type { QuerySpec } from "@/modules/reports/definition";
import type { Database, Refusal } from "@/modules/sources/engines/database";
import { listLinks } from "@/modules/sources/links";
import { listNames } from "@/modules/sources/names";
import { rulesFor } from "@/modules/sources/row-rules";
import { openForReports, openSource } from "@/modules/sources/sources";

import { keptAnswer } from "./answers";
import { compile } from "./compile";
import { ReportError } from "./formula";

export type Cell = string | number | null;

export type QueryResult = {
  /** Dimensions first, as text, then values, as numbers. */
  rows: Cell[][];
  truncated: boolean;
  additive: boolean[];
  skippedFilters: string[];
  sql: string;
  params: string[];
  /** How long the database took, also when the answer was kept. */
  milliseconds: number;
  /** When the numbers were read, as an ISO instant. */
  readAt: string;
};

const CATALOG_LIFETIME = 60_000;
type Cached = { at: number; database: Database; catalog: Promise<Catalog> };
const store = globalThis as unknown as { auralithCatalogs?: Map<string | null, Cached> };

/** Belongs to one connection pool, so a database that was changed never gets the catalog of the one before. */
function catalogOf(sourceId: string | null, database: Database, fresh: boolean): Promise<Catalog> {
  const catalogs = (store.auralithCatalogs ??= new Map());
  const cached = catalogs.get(sourceId);
  if (cached && cached.database === database && !fresh && Date.now() - cached.at < CATALOG_LIFETIME) return cached.catalog;
  const entry = { at: Date.now(), database, catalog: database.catalog() };
  entry.catalog.catch(() => {
    if (catalogs.get(sourceId) === entry) catalogs.delete(sourceId);
  });
  catalogs.set(sourceId, entry);
  return entry.catalog;
}

/** The links and names are read each time, so a change counts at once, also when another copy of the app made it. */
async function modelOf(sourceId: string | null, database: Database, fresh = false): Promise<Model> {
  const [catalog, links, names] = await Promise.all([catalogOf(sourceId, database, fresh), listLinks(sourceId), listNames(sourceId)]);
  return withNames(withLinks(catalog, links), names);
}

/** The model of a database. Its tables are read again at most once a minute, unless `fresh` is set. */
export const getModel = async (sourceId: string | null, fresh = false) => modelOf(sourceId, await openSource(sourceId), fresh);

/**
 * Answers a question for a person, so only from the rows they may see. The rules are read each time, as the links are,
 * and are part of the compiled query, so a kept answer only goes to people who may see the same rows.
 * `maxAge` refuses kept answers older than that many milliseconds.
 */
export async function runQuery(person: { id: string }, sourceId: string | null, spec: QuerySpec, maxAge?: number): Promise<QueryResult> {
  const { database, keepMinutes } = await openForReports(sourceId);
  const [model, rules] = await Promise.all([modelOf(sourceId, database), rulesFor(person, sourceId)]);
  const query = compile(database.dialect, model, spec, rules);
  const key = JSON.stringify([sourceId, query.text, query.params, query.checks, query.order]);
  try {
    const { answer, at } = await keptAnswer({ database, key, minutes: keepMinutes, maxAge }, async () => {
      const started = performance.now();
      // One snapshot, so no row can come in between the check and the totals.
      const read = query.checks.length ? await database.readChecked(query) : { rows: await database.read(query.text, query.params) };
      if (read.problem !== undefined) throw new ReportError(read.problem);
      return { rows: read.rows as Cell[][], milliseconds: Math.round(performance.now() - started) };
    });
    return {
      rows: answer.rows.slice(0, spec.limit),
      truncated: answer.rows.length > spec.limit,
      additive: query.additive,
      skippedFilters: query.skippedFilters,
      sql: query.text,
      params: query.params,
      milliseconds: answer.milliseconds,
      readAt: new Date(at).toISOString(),
    };
  } catch (error) {
    throw readable(error, database.refusal(error));
  }
}

/** Puts the database errors a report can cause into plain words. Others stay as they are. */
function readable(error: unknown, refusal: Refusal | undefined): unknown {
  switch (refusal) {
    case "too-slow":
      return new ReportError("This took longer than 15 seconds, so it was stopped. Try a filter or fewer fields.");
    case "not-allowed":
      return new ReportError("The report's database role isn't allowed to read this table.");
    case "changed":
      return new ReportError("The database has changed. Refresh the fields and try again.");
    case "bad-value":
      return new ReportError("The database couldn't work out a value. Check the formula and the filters.");
    default:
      return error;
  }
}
