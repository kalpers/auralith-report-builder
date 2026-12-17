import type { Sql } from "postgres";

import { introspect } from "@/modules/model/introspect";
import { withLinks, type Catalog } from "@/modules/model/links";
import { withNames } from "@/modules/model/names";
import type { Model } from "@/modules/model/types";
import type { QuerySpec } from "@/modules/reports/definition";
import { listLinks } from "@/modules/sources/links";
import { listNames } from "@/modules/sources/names";
import { rulesFor } from "@/modules/sources/row-rules";
import { openSource } from "@/modules/sources/sources";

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
  milliseconds: number;
};

const CATALOG_LIFETIME = 60_000;
type Cached = { at: number; sql: Sql; catalog: Promise<Catalog> };
const store = globalThis as unknown as { auralithCatalogs?: Map<string | null, Cached> };

/** Belongs to one connection pool, so a database that was changed never gets the catalog of the one before. */
function catalogOf(sourceId: string | null, sql: Sql, fresh: boolean): Promise<Catalog> {
  const catalogs = (store.auralithCatalogs ??= new Map());
  const cached = catalogs.get(sourceId);
  if (cached && cached.sql === sql && !fresh && Date.now() - cached.at < CATALOG_LIFETIME) return cached.catalog;
  const entry = { at: Date.now(), sql, catalog: introspect(sql) };
  entry.catalog.catch(() => {
    if (catalogs.get(sourceId) === entry) catalogs.delete(sourceId);
  });
  catalogs.set(sourceId, entry);
  return entry.catalog;
}

/** The links and names are read each time, so a change counts at once, also when another copy of the app made it. */
async function modelOf(sourceId: string | null, sql: Sql, fresh = false): Promise<Model> {
  const [catalog, links, names] = await Promise.all([catalogOf(sourceId, sql, fresh), listLinks(sourceId), listNames(sourceId)]);
  return withNames(withLinks(catalog, links), names);
}

/** The model of a database. Its tables are read again at most once a minute, unless `fresh` is set. */
export const getModel = async (sourceId: string | null, fresh = false) => modelOf(sourceId, await openSource(sourceId), fresh);

/** Answers a question for a person, so only from the rows they may see. The rules are read each time, as the links are. */
export async function runQuery(person: { id: string }, sourceId: string | null, spec: QuerySpec): Promise<QueryResult> {
  const sql = await openSource(sourceId);
  const [model, rules] = await Promise.all([modelOf(sourceId, sql), rulesFor(person, sourceId)]);
  const query = compile(model, spec, rules);
  const started = performance.now();
  const answer = async (on: Pick<Sql, "unsafe">) => {
    for (const { text, problem } of query.checks) {
      if ((await on.unsafe(text)).length) throw new ReportError(problem);
    }
    return [...(await on.unsafe(query.text, query.params).values())] as Cell[][];
  };
  try {
    // One snapshot, so no row can come in between the check and the totals.
    const rows = query.checks.length ? await sql.begin("isolation level repeatable read read only", answer) : await answer(sql);
    return {
      rows: rows.slice(0, spec.limit),
      truncated: rows.length > spec.limit,
      additive: query.additive,
      skippedFilters: query.skippedFilters,
      sql: query.text,
      params: query.params,
      milliseconds: Math.round(performance.now() - started),
    };
  } catch (error) {
    throw readable(error);
  }
}

/** Puts the database errors a report can cause into plain words. Others stay as they are. */
function readable(error: unknown): unknown {
  const { code } = error as { code?: string };
  if (code === "57014") return new ReportError("This took longer than 15 seconds, so it was stopped. Try a filter or fewer fields.");
  if (code === "42501") return new ReportError("The report's database role isn't allowed to read this table.");
  if (code === "42P01" || code === "42703") return new ReportError("The database has changed. Refresh the fields and try again.");
  if (code?.startsWith("22")) return new ReportError("The database couldn't work out a value. Check the formula and the filters.");
  return error;
}
