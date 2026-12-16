import { dataSql } from "@/db";
import { introspect } from "@/modules/model/introspect";
import type { Model } from "@/modules/model/types";
import type { QuerySpec } from "@/modules/reports/definition";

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
const store = globalThis as unknown as { auralithModel?: { at: number; model: Promise<Model> } };

/** The model, read again from the database at most once a minute unless `fresh` is set. */
export function getModel(fresh = false): Promise<Model> {
  const cached = store.auralithModel;
  if (cached && !fresh && Date.now() - cached.at < MODEL_LIFETIME) return cached.model;
  const entry = { at: Date.now(), model: introspect(dataSql()) };
  entry.model.catch(() => {
    if (store.auralithModel === entry) store.auralithModel = undefined;
  });
  store.auralithModel = entry;
  return entry.model;
}

export async function runQuery(spec: QuerySpec): Promise<QueryResult> {
  const query = compile(await getModel(), spec);
  const started = performance.now();
  try {
    const rows = [...(await dataSql().unsafe(query.text, query.params).values())] as Cell[][];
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
