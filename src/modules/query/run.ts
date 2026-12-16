import type { Sql } from "postgres";

import { introspect } from "@/modules/model/introspect";
import type { Model } from "@/modules/model/types";
import type { QuerySpec } from "@/modules/reports/definition";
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

const MODEL_LIFETIME = 60_000;
type Cached = { at: number; sql: Sql; model: Promise<Model> };
const store = globalThis as unknown as { auralithModels?: Map<string | null, Cached> };

/** Belongs to one connection pool, so a database that was changed never gets the model of the one before. */
function modelOf(sourceId: string | null, sql: Sql, fresh = false): Promise<Model> {
  const models = (store.auralithModels ??= new Map());
  const cached = models.get(sourceId);
  if (cached && cached.sql === sql && !fresh && Date.now() - cached.at < MODEL_LIFETIME) return cached.model;
  const entry = { at: Date.now(), sql, model: introspect(sql) };
  entry.model.catch(() => {
    if (models.get(sourceId) === entry) models.delete(sourceId);
  });
  models.set(sourceId, entry);
  return entry.model;
}

/** The model of a database, read again at most once a minute unless `fresh` is set. */
export const getModel = async (sourceId: string | null, fresh = false) => modelOf(sourceId, await openSource(sourceId), fresh);

export async function runQuery(sourceId: string | null, spec: QuerySpec): Promise<QueryResult> {
  const sql = await openSource(sourceId);
  const query = compile(await modelOf(sourceId, sql), spec);
  const started = performance.now();
  try {
    const rows = [...(await sql.unsafe(query.text, query.params).values())] as Cell[][];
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
