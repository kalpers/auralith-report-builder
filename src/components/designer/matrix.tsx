"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

import type { Cell, QueryResult } from "@/modules/query/run";
import { dimensionLabel, isPivot, isShaded, matrixFields, showsTotals, shownValues, valueLabel } from "@/modules/reports/build";
import type { QuerySpec, Source } from "@/modules/reports/definition";

import { useData } from "./data";
import { formatDimension, formatValue, valueFormat } from "./format";
import { byPath, columnHeadings, matrixPaths, matrixQuestions, nestedLines, pathKey, sortByValue, sortsByValue, type Line, type Path } from "./matrix-layout";
import { CutNote, filtersFor, Notes } from "./table-parts";
import { CHART_THEMES, useThemeName } from "./theme";
import type { BodyProps } from "./visual-body";

type Spec = QuerySpec & { source: Source };
/** `spec` is the question that `result` answers, so the totals always belong to the cells. */
type MatrixProps = BodyProps & { result: QueryResult; spec: Spec };

const MOST_COLUMNS = 40;

type AnswersProps = {
  questions: (Spec | undefined)[];
  found?: (QueryResult | undefined)[];
  problem?: string;
  children: (answers: (QueryResult | undefined)[], problem?: string) => React.ReactNode;
};

/** Asks any number of questions, one in each nested copy. An answer that is still loading is left out: an older one wouldn't match the cells. */
function Answers({ questions: [question, ...rest], found = [], problem, children }: AnswersProps) {
  const { shown, loading, error } = useData<QueryResult>("/api/query", question, undefined);
  const answers = [...found, loading ? undefined : shown?.data];
  if (!rest.length) return children(answers, problem ?? error);
  return <Answers questions={rest} found={answers} problem={problem ?? error}>{children}</Answers>;
}

/** Fields down the side and across the top. Its flat layout is the pivot table. */
export function Matrix(props: MatrixProps) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const { columnTotals, rowTotals, grandTotal, groups } = matrixQuestions(props.visual, props.spec);
  const toggle = (path: Path) =>
    setClosed((now) => {
      const next = new Set(now);
      if (!next.delete(pathKey(path))) next.add(pathKey(path));
      return next;
    });
  return (
    <Answers questions={[columnTotals, rowTotals, grandTotal, ...groups.flatMap(({ cells, totals }) => [cells, totals])]}>
      {(answers, problem) => <Grid {...props} answers={answers} problem={problem} closed={closed} onToggle={toggle} />}
    </Answers>
  );
}

type GridProps = MatrixProps & { answers: (QueryResult | undefined)[]; problem?: string; closed: ReadonlySet<string>; onToggle: (path: Path) => void };

function Grid({ visual, model, measures, result, selection, onSelect, answers, problem, closed, onToggle }: GridProps) {
  const theme = useThemeName();
  const [columnTotals, rowTotals, grandTotal, ...groups] = answers;
  const { rows: rowFields, columns: columnFields } = matrixFields(visual);
  const values = shownValues(visual);
  const formats = values.map((value) => valueFormat(measures, value));
  const flat = isPivot(visual);
  const split = columnFields.length > 0;
  const totals = showsTotals(visual);
  const size = rowFields.length;

  const paths = matrixPaths(result.rows, size, columnFields.length, result.truncated, columnTotals?.rows.map((row) => row.slice(0, columnFields.length)));
  const columns = paths.columns.slice(0, Math.max(1, Math.floor(MOST_COLUMNS / values.length)));
  const headings = columnHeadings(columns);

  const cells = byPath(result.rows, size + columnFields.length);
  const byColumn = byPath(columnTotals?.rows ?? [], columnFields.length);
  const byRow = split ? byPath(rowTotals?.rows ?? [], size) : cells;
  const grand = grandTotal?.rows[0];
  const byGroup = rowFields.slice(1).map((_, i) => ({
    cells: byPath(groups[i * 2]?.rows ?? [], i + 1 + columnFields.length),
    totals: byPath(groups[i * 2 + 1]?.rows ?? [], i + 1),
  }));

  // When rows are missing, the largest may be among them, so sorting by size would mislead.
  const bySize = sortsByValue(visual);
  const sorted = bySize && !result.truncated ? sortByValue(paths.rows, byRow, visual.sort as "value_desc" | "value_asc") : paths.rows;
  const lines: Line[] = flat ? sorted.map((path) => ({ path, group: false })) : nestedLines(sorted, closed);

  const valuesAt = ({ path, group }: Line, column: Path) => (group ? byGroup[path.length - 1]!.cells : cells).get(pathKey([...path, ...column]));
  const totalsOf = ({ path, group }: Line) => (path.length === 0 ? grand : (group ? byGroup[path.length - 1]!.totals : byRow).get(pathKey(path)));

  // Each value has its own scale: revenue and a margin can't share one.
  const scales = values.map((_, i) => {
    let [low, high] = [Infinity, -Infinity];
    for (const cell of cells.values()) {
      if (cell[i] === null) continue;
      low = Math.min(low, Number(cell[i]));
      high = Math.max(high, Number(cell[i]));
    }
    return { low, high };
  });
  const shaded = isShaded(visual);
  const tint = (value: Cell | undefined, i: number) => {
    const { low, high } = scales[i]!;
    if (!shaded || value === null || value === undefined || low >= high) return undefined;
    const strength = Math.round(((Number(value) - low) / (high - low)) * 34);
    return { background: `color-mix(in srgb, ${CHART_THEMES[theme].series[0]} ${strength}%, transparent)` };
  };

  const chosen = JSON.stringify(selection);
  const head = "border-b border-line bg-raised px-2 py-1.5 font-semibold whitespace-nowrap";
  const foot = "border-t border-line bg-raised px-2 py-1.5 text-right tabular-nums";
  const valueRow = split && values.length > 1;
  const headRows = headings.length + (valueRow ? 1 : 0) || 1;
  const labels = values.map((value) => valueLabel(model, measures, value));
  const corner = flat
    ? rowFields.map((field, i) => <th key={`r${i}`} scope="col" rowSpan={headRows} className={`${head} text-left align-bottom`}>{dimensionLabel(model, field)}</th>)
    : <th scope="col" rowSpan={headRows} className={`${head} text-left align-bottom`}>{rowFields.map((field) => dimensionLabel(model, field)).join(", ")}</th>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div data-fit className="min-h-0 flex-1 overflow-auto">
        <CutNote />
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 z-10">
            {headings.map((level, depth) => (
              <tr key={depth}>
                {depth === 0 && corner}
                {level.map(({ path, count }, i) => (
                  <th key={i} scope={count * values.length > 1 ? "colgroup" : "col"} colSpan={count * values.length} className={`${head} ${count * values.length > 1 ? "text-center" : "text-right"}`}>
                    {formatDimension(model, columnFields[depth]!, path[depth]!)}
                  </th>
                ))}
                {depth === 0 && totals && (
                  <th scope={values.length > 1 ? "colgroup" : "col"} colSpan={values.length} rowSpan={headings.length} className={`${head} align-bottom ${values.length > 1 ? "text-center" : "text-right"}`}>Total</th>
                )}
              </tr>
            ))}
            {(!split || valueRow) && (
              <tr>
                {!split && corner}
                {[...columns, ...(split && totals ? ["total"] : [])].flatMap((_, c) => labels.map((label, i) => <th key={`${c}:${i}`} scope="col" className={`${head} text-right`}>{label}</th>))}
              </tr>
            )}
          </thead>
          <tbody>
            {lines.map((line) => {
              const { path, group } = line;
              const total = split && totals ? totalsOf(line) : undefined;
              return (
                <tr key={`${group}${pathKey(path)}`} className={group ? "font-semibold" : flat ? "hover:bg-hover/60" : ""}>
                  {flat ? (
                    path.map((name, i) => <th key={i} scope="row" className="border-b border-line/60 px-2 py-1 text-left font-normal whitespace-nowrap">{formatDimension(model, rowFields[i]!, name)}</th>)
                  ) : (
                    <th scope="row" className={`py-1 pr-2 text-left whitespace-nowrap ${group ? "" : "font-normal"}`} style={{ paddingLeft: 8 + (path.length - 1) * 16 + (group || size === 1 ? 0 : 18) }}>
                      {group ? (
                        <button type="button" className="inline-flex items-center gap-1" aria-expanded={!closed.has(pathKey(path))} onClick={() => onToggle(path)}>
                          {closed.has(pathKey(path)) ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                          {formatDimension(model, rowFields[path.length - 1]!, path.at(-1)!)}
                        </button>
                      ) : formatDimension(model, rowFields[path.length - 1]!, path.at(-1)!)}
                    </th>
                  )}
                  {columns.map((column, c) => {
                    const found = valuesAt(line, column);
                    const filters = filtersFor([...rowFields.slice(0, path.length), ...columnFields], [...path, ...column]);
                    const active = selection !== undefined && chosen === JSON.stringify(filters);
                    return values.map((_, i) => (
                      <td
                        key={`${c}:${i}`} style={group ? undefined : tint(found?.[i], i)} onClick={() => onSelect?.(filters)}
                        className={`px-2 py-1 text-right tabular-nums ${flat ? "border-b border-line/60" : "rounded-sm border border-raised"} ${onSelect ? "cursor-pointer" : ""} ${active ? "outline-2 -outline-offset-2 outline-accent" : ""}`}
                      >
                        {formatValue(found?.[i], formats[i]!)}
                      </td>
                    ));
                  })}
                  {split && totals && values.map((_, i) => (
                    <td key={`t${i}`} className={`px-2 py-1 text-right font-semibold tabular-nums ${flat ? "border-b border-line/60" : ""}`}>{formatValue(total?.[i], formats[i]!)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          {totals && size > 0 && (
            <tfoot className="sticky bottom-0">
              <tr className="font-semibold">
                <th scope="row" colSpan={flat ? size : 1} className="border-t border-line bg-raised px-2 py-1.5 text-left">Total</th>
                {columns.map((column, c) => values.map((_, i) => (
                  <td key={`${c}:${i}`} className={foot}>{formatValue((split ? byColumn.get(pathKey(column)) : grand)?.[i], formats[i]!)}</td>
                )))}
                {split && values.map((_, i) => <td key={`t${i}`} className={foot}>{formatValue(grand?.[i], formats[i]!)}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <Notes
        notes={[
          result.truncated && `There is too much to show. These are the first ${sorted.length.toLocaleString()} rows${bySize ? ", in order of name instead of size" : ""}.`,
          columns.length < paths.columns.length && `Only the first ${columns.length} of ${paths.columns.length.toLocaleString()} columns are shown.`,
          problem && `Some totals are missing. ${problem}`,
        ]}
        skipped={result.skippedFilters}
      />
    </div>
  );
}
