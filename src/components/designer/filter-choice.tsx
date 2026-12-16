"use client";

import { useState } from "react";

import { findColumn, type Model } from "@/modules/model/types";
import type { QueryResult } from "@/modules/query/run";
import type { Dimension, Filter, Source } from "@/modules/reports/definition";

import { useData } from "./data";
import { formatDimension } from "./format";

/** A filter as it starts: it lets everything through. */
export function newFilter(model: Model, field: Dimension): Filter {
  const type = findColumn(model, field.table, field.column)?.type;
  if (type === "date") return { field: { ...field, grain: "day" }, test: { op: "range" } };
  return { field, test: type === "number" ? { op: "range" } : { op: "in", values: [] } };
}

type Props = { model: Model; filter: Filter; source?: Source; onChange: (filter: Filter) => void };

/** The controls to choose what a filter lets through. Slicers and the filter lists both use it. */
export function FilterChoice(props: Props) {
  return props.filter.test.op === "range" ? <RangeChoice {...props} /> : <ListChoice {...props} />;
}

function RangeChoice({ model, filter, onChange }: Props) {
  const isDate = findColumn(model, filter.field.table, filter.field.column)?.type === "date";
  const test = filter.test.op === "range" ? filter.test : { op: "range" as const };
  return (
    <div className="flex flex-wrap items-end gap-2">
      {(["min", "max"] as const).map((end) => (
        <label key={end} className="min-w-28 flex-1 text-xs text-muted">
          {isDate ? (end === "min" ? "From" : "To") : end === "min" ? "At least" : "At most"}
          <input
            type={isDate ? "date" : "number"}
            step="any"
            className="input mt-1 text-fg"
            value={test[end] ?? ""}
            onChange={(event) => onChange({ ...filter, test: { ...test, [end]: event.target.value || undefined } })}
          />
        </label>
      ))}
    </div>
  );
}

function ListChoice({ model, filter, source, onChange }: Props) {
  const [search, setSearch] = useState("");
  const { field, test } = filter;
  const { shown, error } = useData<QueryResult>(
    "/api/query",
    {
      dimensions: [field], values: [], measures: [], sort: "category", limit: 500, source,
      filters: search.trim() ? [{ field, test: { op: "contains", text: search.trim() } }] : [],
    },
    undefined,
  );
  const chosen = test.op === "in" ? test.values : [];
  if (error) return <p className="text-xs text-danger">{error}</p>;
  const values = (shown?.data.rows ?? []).map((row) => row[0] as string | null);
  const toggle = (value: string | null) =>
    onChange({ ...filter, test: { op: "in", values: chosen.includes(value) ? chosen.filter((item) => item !== value) : [...chosen, value] } });

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      {(values.length > 8 || search) && (
        <input type="search" className="input shrink-0" placeholder="Search" aria-label="Search the list" value={search} onChange={(event) => setSearch(event.target.value)} />
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {values.map((value) => (
          <li key={value ?? "\0"}>
            <label className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-hover">
              <input type="checkbox" className="h-4 w-4 shrink-0 accent-accent" checked={chosen.includes(value)} onChange={() => toggle(value)} />
              <span className="truncate">{formatDimension(model, field, value)}</span>
            </label>
          </li>
        ))}
        {shown && !values.length && <li className="px-1 text-sm text-muted">Nothing found</li>}
      </ul>
      {shown?.data.truncated && <p className="shrink-0 text-xs text-muted">First 500. Search to find more.</p>}
    </div>
  );
}
