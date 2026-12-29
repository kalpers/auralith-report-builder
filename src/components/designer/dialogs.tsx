"use client";

import { ArrowDown, ArrowUp, Check, Copy, Plus, Trash2 } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";

import { offeredTables, type Model } from "@/modules/model/types";
import type { Driver, Explanation } from "@/modules/query/explain";
import { checkMeasure } from "@/modules/query/formula";
import type { QueryResult } from "@/modules/query/run";
import { activeFilters, dimensionLabel, inSentence, newVisual, shownDimensions, valueLabel, visualQuery, type DrillPath } from "@/modules/reports/build";
import { newId, type Condition, type Filter, type Format, type Measure, type Source, type Visual } from "@/modules/reports/definition";

import { useData } from "./data";
import { formatDate, formatDimension, formatValue, valueFormat } from "./format";
import { Dialog } from "./overlays";

const FORMAT_NAMES: Record<Format, string> = { number: "Number", percent: "Percent", usd: "US dollars", eur: "Euros", gbp: "Pounds" };
const PLAIN_NAME = /^[A-Za-z_][\w$]*$/;
const written = (name: string) => (PLAIN_NAME.test(name) ? name : `"${name.replaceAll('"', '""')}"`);

type MeasureProps = {
  model: Model;
  measures: Measure[];
  source: Source;
  measure?: Measure;
  onSave: (measure: Measure) => void;
  onDelete: (measure: Measure) => void;
  onClose: () => void;
};

export function MeasureDialog({ model, measures, source, measure, onSave, onDelete, onClose }: MeasureProps) {
  const [draft, setDraft] = useState<Measure>(() => measure ?? { id: newId(), name: "", formula: "", format: "number" });
  const box = useRef<HTMLTextAreaElement>(null);
  const problem = checkMeasure(model, measures, draft);
  const formulaProblem = checkMeasure(model, measures, { ...draft, name: draft.name.trim() || "\u0001" });
  const settled = useDeferredValue(draft);
  const valid = !checkMeasure(model, measures, settled);
  const preview = useData<QueryResult>(
    "/api/query",
    valid
      ? { dimensions: [], values: [{ type: "measure", id: settled.id }], filters: [], measures: [...measures.filter((item) => item.id !== settled.id), settled], sort: "category", limit: 1, source }
      : undefined,
    undefined,
  );

  const insert = (text: string) => {
    const element = box.current!;
    const { selectionStart: start, selectionEnd: end } = element;
    const formula = draft.formula.slice(0, start) + text + draft.formula.slice(end);
    setDraft({ ...draft, formula });
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(start + text.length, start + text.length);
    });
  };
  const unique = (name: string) => model.tables.filter((table) => table.name.toLowerCase() === name.toLowerCase()).length === 1;

  return (
    <Dialog title={measure ? "Edit measure" : "New measure"} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!problem) onSave({ ...draft, name: draft.name.trim() });
        }}
      >
        <div className="flex gap-3">
          <label className="flex-1 text-sm">
            Name
            <input className="input mt-1" data-first maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </label>
          <label className="w-36 text-sm">
            Show as
            <select className="input mt-1" value={draft.format} onChange={(event) => setDraft({ ...draft, format: event.target.value as Format })}>
              {Object.entries(FORMAT_NAMES).map(([format, name]) => <option key={format} value={format}>{name}</option>)}
            </select>
          </label>
        </div>
        <label className="text-sm">
          Formula
          <textarea
            ref={box} spellCheck={false} maxLength={1000} rows={4} value={draft.formula} placeholder="SUM(orders.total) / COUNT(orders)"
            className="input mt-1 h-auto resize-y py-2 font-mono" onChange={(event) => setDraft({ ...draft, formula: event.target.value })}
          />
        </label>
        <div className="flex gap-2">
          <select
            className="input" aria-label="Insert a field" value=""
            onChange={(event) => insert(event.target.value)}
          >
            <option value="">Insert a field</option>
            {measures.some((item) => item.id !== draft.id) && (
              <optgroup label="Measures">
                {measures.filter((item) => item.id !== draft.id).map((item) => <option key={item.id} value={`[${item.name}]`}>{item.name}</option>)}
              </optgroup>
            )}
            {offeredTables(model).map((table) => {
              const prefix = `${unique(table.name) ? "" : `${written(table.schema)}.`}${written(table.name)}`;
              return (
                <optgroup key={table.key} label={table.label}>
                  {table.columns.map((column) => <option key={column.name} value={`${prefix}.${written(column.name)}`}>{column.label}</option>)}
                </optgroup>
              );
            })}
          </select>
          <select className="input w-52" aria-label="Insert a function" value="" onChange={(event) => insert(event.target.value)}>
            <option value="">Insert a function</option>
            {["SUM", "AVG", "MIN", "MAX", "COUNT", "COUNT_DISTINCT"].map((name) => <option key={name} value={`${name}(`}>{name}</option>)}
          </select>
        </div>
        <p role="status" className="min-h-10 rounded-md bg-hover px-3 py-2 text-sm">
          {formulaProblem ? (
            <span className={draft.formula ? "text-danger" : "text-muted"}>{draft.formula ? formulaProblem : "Work with whole columns: SUM(items.quantity * items.price). Use other measures in square brackets: [Revenue] / [Orders]."}</span>
          ) : problem ? (
            <span className="text-muted">{problem}</span>
          ) : preview.error ? (
            <span className="text-danger">{preview.error}</span>
          ) : (
            <>For all data: <strong className={preview.loading ? "opacity-50" : ""}>{formatValue(preview.shown?.data.rows[0]?.[0], draft.format) || "blank"}</strong></>
          )}
        </p>
        <div className="flex justify-end gap-2">
          {measure && (
            <button type="button" className="button mr-auto text-danger" onClick={() => onDelete(measure)}>
              <Trash2 size={15} aria-hidden /> Delete
            </button>
          )}
          <button type="submit" className="button-primary" disabled={Boolean(problem)}>Save measure</button>
        </div>
      </form>
    </Dialog>
  );
}

type QueryProps = { model: Model; measures: Measure[]; visual: Visual; drill: DrillPath; filters: Condition[]; source: Source; onClose: () => void };

export function SqlDialog({ model, measures, visual, drill, filters, source, onClose }: QueryProps) {
  const spec = visualQuery(model, visual, drill, filters, measures);
  const { shown, error } = useData<QueryResult>("/api/query", spec && { ...spec, source }, undefined);
  const [copied, setCopied] = useState(false);
  const result = shown?.data;
  return (
    <Dialog title="The SQL behind this visual" onClose={onClose}>
      {error && <p className="text-sm text-danger">{error}</p>}
      {!result && !error && <p className="text-sm text-muted">This visual has no query yet.</p>}
      {result && (
        <>
          <pre className="max-h-[55vh] overflow-auto rounded-md border border-line bg-sidebar p-3 font-mono text-xs leading-relaxed">{result.sql}</pre>
          {result.params.length > 0 && <p className="mt-2 text-xs break-words text-muted">{result.params.map((param, i) => `$${i + 1} = ${param}`).join(", ")}</p>}
          <div className="mt-3 flex items-center justify-between text-sm text-muted">
            <span>{result.rows.length.toLocaleString()} rows in {result.milliseconds} ms</span>
            <button type="button" className="button text-fg" onClick={() => void navigator.clipboard.writeText(result.sql).then(() => setCopied(true))}>
              {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

type ExplainProps = QueryProps & { selection?: Filter[]; onAdd?: (visual: Visual) => void };

/** Says what drove a change between one period and the one before. */
export function ExplainDialog({ model, measures, visual, drill, filters, selection, source, onAdd, onClose }: ExplainProps) {
  const field = shownDimensions(visual, drill)[0]!;
  const value = visual.values[0]!;
  const clicked = selection?.[0]?.test.op === "in" ? selection[0].test.values[0] : undefined;
  const [picked, setPicked] = useState<string | undefined>(clicked ?? undefined);

  const series = selection?.slice(1) ?? [];
  const within = activeFilters([...visual.filters, ...drill, ...filters, ...series]);
  const periods = useData<QueryResult>("/api/query", { dimensions: [field], values: [value], filters: within, measures, sort: "category", limit: 5000, source }, undefined);
  const options = (periods.shown?.data.rows ?? []).map((row) => row[0]).filter((item) => item !== null).map(String).slice(1);
  const period = picked ?? options.at(-1);
  const { shown, error, loading } = useData<Explanation>("/api/explain", period ? { value, field, period, filters: within, measures, source } : undefined, undefined);

  const format = valueFormat(measures, value);
  const grain = field.grain ?? "day";
  const name = valueLabel(model, measures, value);
  const result = shown?.data;
  const change = result ? result.current - result.previous : 0;
  const problem = periods.error ?? error;

  const add = (driver: Driver) =>
    onAdd?.({
      ...newVisual("bar", { x: 0, y: 0 }), category: [driver.field], values: [value],
      filters: [...visual.filters, ...drill, ...series, { field, test: { op: "in", values: [result!.period] } }],
      title: `${name} by ${inSentence(dimensionLabel(model, driver.field))}, ${formatDate(result!.period, grain)}`,
    });

  return (
    <Dialog title="What changed?" onClose={onClose} side>
      <label className="mb-4 flex shrink-0 items-center gap-2 text-sm">
        <span className="text-muted">Period</span>
        <select className="input w-auto flex-1" value={period ?? ""} onChange={(event) => setPicked(event.target.value)}>
          {period && !options.includes(period) && <option value={period}>{formatDate(period, grain)}</option>}
          {options.toReversed().map((item) => <option key={item} value={item}>{formatDate(item, grain)}</option>)}
        </select>
      </label>
      {problem && <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">{problem}</p>}
      {!problem && !result && <p className="text-sm text-muted">{periods.loading || loading ? "Comparing every field" : "There is only one period, so there is nothing to compare."}</p>}
      {result && !problem && (
        <div className={`min-h-0 flex-1 overflow-y-auto ${loading ? "opacity-50" : ""}`}>
          <p className="text-3xl font-semibold tracking-tight">{change > 0 ? "+" : ""}{formatValue(change, format, true)}</p>
          <p className="mb-5 text-sm text-muted">
            {name}{series.length > 0 && ` (${series.map((filter) => formatDimension(model, filter.field, filter.test.op === "in" ? filter.test.values[0]! : null)).join(", ")})`} went from {formatValue(result.previous, format, true)} in{" "}
            {formatDate(result.previousPeriod, grain)} to {formatValue(result.current, format, true)} in {formatDate(result.period, grain)}. These fields changed the most unevenly, so look here first.
          </p>
          {result.drivers.map((driver) => {
            const largest = Math.max(...driver.items.map((item) => Math.abs(item.change)), 1e-9);
            return (
              <section key={`${driver.field.table}.${driver.field.column}`} className="mb-4 rounded-lg border border-line p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">{dimensionLabel(model, driver.field)}</h3>
                  {onAdd && (
                    <button type="button" className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-link hover:bg-hover" onClick={() => add(driver)}>
                      <Plus size={13} aria-hidden /> Add as a chart
                    </button>
                  )}
                </div>
                <ul className="space-y-2">
                  {driver.items.map((item) => {
                    const Arrow = item.change < 0 ? ArrowDown : ArrowUp;
                    return (
                      <li key={item.value ?? "\0"} className="text-sm" title={`${formatValue(item.previous, format)} to ${formatValue(item.current, format)}`}>
                        <div className="flex justify-between gap-3">
                          <span className="truncate">{formatDimension(model, driver.field, item.value)}</span>
                          <span className="shrink-0 tabular-nums">
                            <Arrow size={12} className="mr-0.5 inline align-[-1px] text-muted" aria-label={item.change < 0 ? "Down" : "Up"} />
                            {formatValue(Math.abs(item.change), format, true)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex h-1.5" aria-hidden>
                          <span className="flex w-1/2 justify-end border-r border-control">{item.change < 0 && <span className="rounded-l-sm bg-[#ec4647]" style={{ width: `${(-item.change / largest) * 100}%` }} />}</span>
                          <span className="flex w-1/2">{item.change > 0 && <span className="rounded-r-sm bg-[#257de0]" style={{ width: `${(item.change / largest) * 100}%` }} />}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {!result.drivers.length && <p className="text-sm text-muted">No text field has few enough items to compare.</p>}
        </div>
      )}
    </Dialog>
  );
}
