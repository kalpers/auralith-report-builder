"use client";

import { ArrowDown, ArrowUp, TriangleAlert } from "lucide-react";

import type { Model } from "@/modules/model/types";
import type { Cell, QueryResult } from "@/modules/query/run";
import {
  dimensionLabel, isChart, missing, shownDimensions, shownValues, valueLabel, visualQuery, visualTitle, type DrillPath,
} from "@/modules/reports/build";
import type { Condition, Filter, Measure, QuerySpec, Source, Visual } from "@/modules/reports/definition";

import { Chart, chartProblem } from "./chart";
import { useData } from "./data";
import { FilterChoice, newFilter } from "./filter-choice";
import { formatDimension, formatValue, valueFormat } from "./format";
import { Matrix } from "./matrix";
import { CutNote, filtersFor, Notes } from "./table-parts";
import { CHART_THEMES, useThemeName } from "./theme";

export type BodyProps = {
  visual: Visual;
  model: Model;
  measures: Measure[];
  /** Filters from the page, the slicers and the other visuals. */
  filters: Condition[];
  drill: DrillPath;
  selection?: Filter[];
  onSelect?: (filters: Filter[]) => void;
  slicer?: Filter;
  onSlicer?: (filter: Filter) => void;
  asTable?: boolean;
  source: Source;
};

type Spec = QuerySpec & { source: Source };

const specFor = ({ model, visual, drill, filters, measures, source }: BodyProps): Spec | undefined => {
  const spec = visualQuery(model, visual, drill, filters, measures);
  return spec && { ...spec, source };
};

type Asked = { visual: Visual; drill: DrillPath; spec?: Spec };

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
  const { shown, error, loading } = useData<QueryResult, Asked>("/api/query", spec, { visual, drill, spec });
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
          <Matrix {...asked} result={data} spec={extra.spec!} />
        ) : problem ? (
          <Message problem>{problem}</Message>
        ) : (
          <Chart
            visual={extra.visual} drill={extra.drill} result={data} model={model} measures={measures}
            selection={selection} onSelect={onSelect} label={visualTitle(model, measures, extra.visual, extra.drill)}
          />
        )}
      </div>
      {/* A matrix has its own notes: its rows aren't those of the answer. */}
      {(asTable || extra.visual.type !== "matrix") && <Notes notes={[limited && `Only the first ${data.rows.length.toLocaleString()} rows are shown.`]} skipped={data.skippedFilters} />}
    </div>
  );
}

type TableProps = BodyProps & { result: QueryResult; spec?: Spec };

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
      <Notes notes={[]} skipped={total.shown.data.skippedFilters} />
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
