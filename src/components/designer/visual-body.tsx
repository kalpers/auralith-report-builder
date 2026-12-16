"use client";

import { ArrowDown, ArrowUp, TriangleAlert } from "lucide-react";

import type { Model } from "@/modules/model/types";
import type { Cell, QueryResult } from "@/modules/query/run";
import {
  dimensionLabel, isChart, missing, shownDimensions, shownValues, valueLabel, visualQuery, visualTitle, type DrillPath,
} from "@/modules/reports/build";
import type { Filter, Measure, QuerySpec, Source, Visual } from "@/modules/reports/definition";

import { Chart, chartProblem } from "./chart";
import { useData } from "./data";
import { FilterChoice, newFilter } from "./filter-choice";
import { formatDimension, formatValue, valueFormat } from "./format";
import { CHART_THEMES, useThemeName } from "./theme";

export type BodyProps = {
  visual: Visual;
  model: Model;
  measures: Measure[];
  /** Filters from the page, the slicers and the other visuals. */
  filters: Filter[];
  drill: DrillPath;
  selection?: Filter[];
  onSelect?: (filters: Filter[]) => void;
  slicer?: Filter;
  onSlicer?: (filter: Filter) => void;
  asTable?: boolean;
  /** Set for people who can only view: the saved visual their requests are for. */
  source?: Source;
};

type Spec = QuerySpec & { source?: Source };

const specFor = ({ model, visual, drill, filters, measures, source }: BodyProps): Spec | undefined => {
  const spec = visualQuery(model, visual, drill, filters, measures);
  return spec && { ...spec, source };
};

type Asked = { visual: Visual; drill: DrillPath };

function Message({ children, problem = false }: { children: React.ReactNode; problem?: boolean }) {
  return (
    <div className="flex h-full items-center justify-center gap-2 overflow-auto p-2 text-center text-sm text-muted">
      {problem && <TriangleAlert size={16} className="shrink-0 text-warning" aria-hidden />}
      <p>{children}</p>
    </div>
  );
}

export function VisualBody(props: BodyProps) {
  const { visual, model, slicer, onSlicer } = props;
  if (visual.type === "text") {
    return <p className="h-full overflow-auto text-base whitespace-pre-wrap">{visual.text || <span className="text-muted">Write something in the Build panel</span>}</p>;
  }
  const gap = missing(visual);
  if (gap) return <Message>{gap}</Message>;
  if (visual.type === "slicer") {
    const field = visual.category[0]!;
    const same = slicer && slicer.field.table === field.table && slicer.field.column === field.column && slicer.field.grain === field.grain;
    return <FilterChoice source={props.source} model={model} filter={same ? slicer : newFilter(model, field)} onChange={(filter) => onSlicer?.(filter)} />;
  }
  if (visual.type === "card") return <Card {...props} />;
  return <Data {...props} />;
}

function Data(props: BodyProps) {
  const { visual, model, measures, drill, selection, onSelect, asTable } = props;
  const spec = specFor(props);
  const { shown, error, loading } = useData<QueryResult, Asked>("/api/query", spec, { visual, drill });
  if (error) return <Message problem>{error}</Message>;
  if (!shown) return <Message>Loading</Message>;
  const { data, extra } = shown;
  if (!data.rows.length) return <Message>No data for these filters</Message>;

  const asked = { ...props, visual: extra.visual, drill: extra.drill };
  const problem = chartProblem({ visual: extra.visual, result: data });
  const limited = data.truncated && !(extra.visual.topN && isChart(extra.visual.type) && shownDimensions(extra.visual, extra.drill).length === 1);
  return (
    <div className={`flex h-full min-h-0 flex-col transition-opacity ${loading ? "opacity-50" : ""}`} aria-busy={loading}>
      <div className="min-h-0 flex-1">
        {asTable || extra.visual.type === "table" ? (
          <DataTable {...asked} result={data} spec={spec} />
        ) : extra.visual.type === "matrix" ? (
          <Matrix {...asked} result={data} spec={spec} />
        ) : problem ? (
          <Message problem>{problem}</Message>
        ) : (
          <Chart
            visual={extra.visual} drill={extra.drill} result={data} model={model} measures={measures}
            selection={selection} onSelect={onSelect} label={visualTitle(model, measures, extra.visual, extra.drill)}
          />
        )}
      </div>
      <Notes limited={limited ? data.rows.length : undefined} skipped={data.skippedFilters} />
    </div>
  );
}

function Notes({ limited, skipped }: { limited?: number; skipped: string[] }) {
  if (!limited && !skipped.length) return null;
  const text = [
    limited && `Only the first ${limited.toLocaleString()} rows are shown.`,
    skipped.length && `Not everything here is filtered by ${skipped.join(" or ")}: no link between the tables.`,
  ].filter(Boolean).join(" ");
  return (
    <p className="flex shrink-0 items-center gap-1 pt-1 text-xs text-muted" title={text}>
      <TriangleAlert size={12} className="shrink-0 text-warning" aria-hidden />
      <span className="truncate">{text}</span>
    </p>
  );
}

/** Shown only on paper, when rows are left out. */
const CutNote = () => <p className="cut-note text-xs text-muted">Not everything fits here. Download the CSV for all of it.</p>;

type TableProps = BodyProps & { result: QueryResult; spec?: Spec };

const filtersFor = (dimensions: ReturnType<typeof shownDimensions>, row: Cell[]): Filter[] =>
  dimensions.map((field, i) => ({ field, test: { op: "in", values: [row[i] as string | null] } }));

function DataTable({ visual, drill, model, measures, result, spec, selection, onSelect }: TableProps) {
  const dimensions = shownDimensions(visual, drill);
  const values = shownValues(visual);
  const showTotal = values.length > 0 && result.rows.length > 1;
  // Asked of the database, because averages and ratios can't be added up here.
  const total = useData<QueryResult>("/api/query", showTotal && spec ? { ...spec, dimensions: [], limit: 1 } : undefined, undefined);
  const formats = values.map((value) => valueFormat(measures, value));
  const chosen = JSON.stringify(selection);
  return (
    <div data-fit className="h-full overflow-auto">
      <CutNote />
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            {dimensions.map((field, i) => (
              <th key={`d${i}`} scope="col" className="sticky top-0 border-b border-line bg-raised px-2 py-1.5 text-left font-semibold whitespace-nowrap">{dimensionLabel(model, field)}</th>
            ))}
            {values.map((value, i) => (
              <th key={`v${i}`} scope="col" className="sticky top-0 border-b border-line bg-raised px-2 py-1.5 text-right font-semibold whitespace-nowrap">{valueLabel(model, measures, value)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, r) => {
            const filters = filtersFor(dimensions, row);
            const active = chosen === JSON.stringify(filters);
            return (
              <tr key={r} className={`${active ? "bg-accent-soft" : "hover:bg-hover/60"} ${onSelect ? "cursor-pointer" : ""}`} onClick={() => filters.length && onSelect?.(filters)}>
                {row.map((cell, i) =>
                  i < dimensions.length ? (
                    <td key={i} className="border-b border-line/60 px-2 py-1">{formatDimension(model, dimensions[i]!, cell)}</td>
                  ) : (
                    <td key={i} className="border-b border-line/60 px-2 py-1 text-right tabular-nums">{formatValue(cell, formats[i - dimensions.length]!)}</td>
                  ),
                )}
              </tr>
            );
          })}
        </tbody>
        {total.shown && showTotal && (
          <tfoot>
            <tr className="font-semibold">
              {dimensions.length > 0 && <th scope="row" colSpan={dimensions.length} className="sticky bottom-0 border-t border-line bg-raised px-2 py-1.5 text-left">Total</th>}
              {total.shown.data.rows[0]?.map((cell, i) => (
                <td key={i} className="sticky bottom-0 border-t border-line bg-raised px-2 py-1.5 text-right tabular-nums">{formatValue(cell, formats[i]!)}</td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

const MOST_COLUMNS = 40;

function Matrix({ visual, model, measures, result, spec, selection, onSelect }: TableProps) {
  const theme = useThemeName();
  const rowFields = visual.category.slice(0, 3);
  const columnField = visual.series[0];
  const format = valueFormat(measures, visual.values[0]);
  const ask = (dimensions: QuerySpec["dimensions"] | undefined) => (spec && dimensions ? { ...spec, dimensions, sort: "category" } : undefined);
  const rowTotals = useData<QueryResult>("/api/query", ask(columnField && rowFields), undefined);
  const columnTotals = useData<QueryResult>("/api/query", ask(columnField && [columnField]), undefined);
  const grand = useData<QueryResult>("/api/query", ask([]), undefined);

  const key = (cells: Cell[]) => JSON.stringify(cells);
  const size = rowFields.length;
  const rows = new Map<string, Cell[]>();
  const columns = new Map<string, Cell>();
  const cells = new Map<string, Cell>();
  for (const row of result.rows) {
    const head = row.slice(0, size);
    const member = columnField ? row[size]! : null;
    rows.set(key(head), head);
    columns.set(key([member]), member);
    cells.set(`${key(head)}${key([member])}`, row.at(-1)!);
  }
  // The columns come out in the order of the first row, so they need sorting for the rest.
  const order = new Map(columnTotals.shown?.data.rows.map((row, i) => [key([row[0]!]), i]));
  const shown = [...columns].sort((a, b) => (order.get(a[0]) ?? 0) - (order.get(b[0]) ?? 0)).slice(0, MOST_COLUMNS);
  const totalOf = (totals: typeof rowTotals, head: Cell[]) => totals.shown?.data.rows.find((row) => key(row.slice(0, -1)) === key(head))?.at(-1);

  const numbers = [...cells.values()].filter((value) => value !== null).map(Number);
  const low = Math.min(...numbers);
  const high = Math.max(...numbers);
  const tint = (value: Cell | undefined) => {
    if (value === null || value === undefined || low === high) return undefined;
    const strength = Math.round(((Number(value) - low) / (high - low)) * 34);
    return { background: `color-mix(in srgb, ${CHART_THEMES[theme].series[0]} ${strength}%, transparent)` };
  };
  const chosen = JSON.stringify(selection);
  const head = "sticky top-0 z-10 border-b border-line bg-raised px-2 py-1.5 font-semibold whitespace-nowrap";
  return (
    <div data-fit className="h-full overflow-auto">
      <CutNote />
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            {rowFields.map((field, i) => <th key={i} scope="col" className={`${head} text-left`}>{dimensionLabel(model, field)}</th>)}
            {shown.map(([id, member]) => (
              <th key={id} scope="col" className={`${head} text-right`}>{columnField ? formatDimension(model, columnField, member) : valueLabel(model, measures, visual.values[0]!)}</th>
            ))}
            {columnField && <th scope="col" className={`${head} text-right`}>Total</th>}
          </tr>
        </thead>
        <tbody>
          {[...rows].map(([id, names]) => (
            <tr key={id}>
              {names.map((name, i) => <th key={i} scope="row" className="px-2 py-1 text-left font-normal whitespace-nowrap">{formatDimension(model, rowFields[i]!, name)}</th>)}
              {shown.map(([columnId, member]) => {
                const value = cells.get(`${id}${columnId}`);
                const filters = filtersFor(columnField ? [...rowFields, columnField] : rowFields, [...names, member]);
                return (
                  <td
                    key={columnId} style={tint(value)} onClick={() => onSelect?.(filters)}
                    className={`rounded-sm border border-raised px-2 py-1 text-right tabular-nums ${onSelect ? "cursor-pointer" : ""} ${chosen === JSON.stringify(filters) ? "outline-2 -outline-offset-2 outline-accent" : ""}`}
                  >
                    {formatValue(value, format)}
                  </td>
                );
              })}
              {columnField && <td className="px-2 py-1 text-right font-semibold tabular-nums">{formatValue(totalOf(rowTotals, names), format)}</td>}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <th scope="row" colSpan={size} className="sticky bottom-0 border-t border-line bg-raised px-2 py-1.5 text-left">Total</th>
            {shown.map(([id, member]) => (
              <td key={id} className="sticky bottom-0 border-t border-line bg-raised px-2 py-1.5 text-right tabular-nums">
                {formatValue(columnField ? totalOf(columnTotals, [member]) : grand.shown?.data.rows[0]?.[0], format)}
              </td>
            ))}
            {columnField && <td className="sticky bottom-0 border-t border-line bg-raised px-2 py-1.5 text-right tabular-nums">{formatValue(grand.shown?.data.rows[0]?.[0], format)}</td>}
          </tr>
        </tfoot>
      </table>
      {columns.size > MOST_COLUMNS && <p className="text-xs text-muted">Only the first {MOST_COLUMNS} of {columns.size} columns are shown.</p>}
    </div>
  );
}

function Card(props: BodyProps) {
  const { visual, model, measures } = props;
  const trendField = visual.category[0];
  const spec = specFor({ ...props, drill: [] });
  const total = useData<QueryResult>("/api/query", spec && { ...spec, dimensions: [], limit: 1 }, undefined);
  const trend = useData<QueryResult>("/api/query", trendField ? spec : undefined, undefined);
  const error = total.error ?? trend.error;
  if (error) return <Message problem>{error}</Message>;
  if (!total.shown) return <Message>Loading</Message>;

  const format = valueFormat(measures, visual.values[0]);
  const points = (trend.shown?.data.rows ?? []).filter((row) => row[0] !== null && row[1] !== null);
  const [before, last] = points.length > 1 ? points.slice(-2) : [];
  const change = before && last && Number(before[1]) !== 0 ? (Number(last[1]) - Number(before[1])) / Math.abs(Number(before[1])) : undefined;
  const name = (cell: Cell) => formatDimension(model, trendField!, cell);
  const Arrow = change !== undefined && change < 0 ? ArrowDown : ArrowUp;
  return (
    <div className={`flex h-full min-h-0 flex-col transition-opacity ${total.loading || trend.loading ? "opacity-50" : ""}`}>
      <p className="truncate text-3xl font-semibold tracking-tight">{formatValue(total.shown.data.rows[0]?.[0], format, true)}</p>
      {change !== undefined && (
        <p className="truncate text-xs text-muted" title={`${name(last![0]!)}: ${formatValue(last![1], format)}. ${name(before![0]!)}: ${formatValue(before![1], format)}.`}>
          <Arrow size={12} className="mr-0.5 inline align-[-1px]" aria-label={change < 0 ? "Down" : "Up"} />
          <span className="font-semibold text-fg">{Math.abs(change).toLocaleString(undefined, { style: "percent", maximumFractionDigits: 1 })}</span>{" "}
          {name(last![0]!)} vs {name(before![0]!)}
        </p>
      )}
      <div className="min-h-0 flex-1 pt-1">{points.length > 1 && <Sparkline values={points.map((row) => Number(row[1]))} />}</div>
      <Notes skipped={total.shown.data.skippedFilters} />
    </div>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const theme = CHART_THEMES[useThemeName()];
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values.map((value, i) => [(i / (values.length - 1)) * 100, 28 - ((value - low) / span) * 26 + 1] as const);
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-full max-h-10 w-full" aria-hidden>
      <polyline points={points.map((point) => point.join(",")).join(" ")} fill="none" stroke={theme.series[0]} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
