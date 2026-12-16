"use client";

import { BarChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import type { EChartsCoreOption } from "echarts/core";
import { LegacyGridContainLabel } from "echarts/features";
import { SVGRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";

import { findColumn, type Model } from "@/modules/model/types";
import type { Cell, QueryResult } from "@/modules/query/run";
import { dimensionLabel, shownDimensions, shownValues, valueLabel, type DrillPath } from "@/modules/reports/build";
import type { Filter, Format, Measure, Visual } from "@/modules/reports/definition";

import { fillPeriods, formatDimension, formatValue, valueFormat } from "./format";
import { isPrinting } from "./printing";
import { CHART_THEMES, colorSlots, useThemeName, type ChartTheme } from "./theme";

echarts.use([BarChart, LineChart, PieChart, ScatterChart, GridComponent, LegendComponent, TooltipComponent, LegacyGridContainLabel, SVGRenderer]);

type Input = {
  visual: Visual;
  drill: DrillPath;
  result: QueryResult;
  model: Model;
  measures: Measure[];
  selection?: Filter[];
};

/** Each mark carries the filters that a click on it applies. */
type Mark = { value: unknown; filters?: Filter[]; itemStyle?: object; name?: string };
const OTHER = "Other";
/** The same as --font-sans. ECharts measures text with it, so "inherit" would clip labels. */
const FONT = 'system-ui, "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif';

const sameFilters = (a: Filter[] | undefined, b: Filter[] | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** Why this data can't be drawn this way, or undefined. */
export function chartProblem({ visual, result }: Pick<Input, "visual" | "result">): string | undefined {
  if (visual.type !== "donut") return undefined;
  if (!result.additive[0]) return "A donut needs a value whose parts add up, such as a sum. Try a bar chart.";
  if (result.rows.some((row) => Number(row[1]) < 0)) return "A donut can't show negative values. Try a bar chart.";
  return undefined;
}

function buildOption(input: Input, theme: ChartTheme): { option: EChartsCoreOption; note?: string } {
  const { visual, drill, result, model, measures, selection } = input;
  const dimensions = shownDimensions(visual, drill);
  const values = shownValues(visual);
  const [first, second] = dimensions;
  const formats = values.map((value) => valueFormat(measures, value));
  const names = values.map((value) => valueLabel(model, measures, value));
  const categoryOf = (value: Cell) => (first ? formatDimension(model, first, value) : "");
  const filterFor = (index: number, value: Cell): Filter => ({ field: dimensions[index]!, test: { op: "in", values: [value as string | null] } });
  const dim = (filters: Filter[]) => (selection && !sameFilters(selection, filters) ? { opacity: 0.3 } : {});
  const textStyle = { color: theme.muted, fontSize: 12, fontFamily: FONT };
  const tooltip = {
    confine: true,
    backgroundColor: theme.surface,
    borderColor: theme.axis,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { color: theme.text, fontSize: 12, fontFamily: FONT },
  };
  const legend = { type: "scroll", top: 0, left: 0, itemWidth: 12, itemHeight: 8, itemGap: 14, textStyle, pageTextStyle: textStyle, pageIconColor: theme.muted };
  const base = { animationDuration: 250, animationDurationUpdate: 250, textStyle: { fontFamily: FONT } };

  if (visual.type === "donut") {
    const rows = result.rows.filter((row) => Number(row[1]) > 0).sort((a, b) => Number(b[1]) - Number(a[1]));
    const slots = colorSlots(`${first!.table}.${first!.column}`, rows.slice(0, rows.length > 8 ? 7 : 8).map((row) => categoryOf(row[0]!)));
    const main = rows.filter((row) => slots.has(categoryOf(row[0]!)));
    const rest = rows.filter((row) => !slots.has(categoryOf(row[0]!))).reduce((sum, row) => sum + Number(row[1]), 0);
    const data: Mark[] = main.map((row) => {
      const filters = [filterFor(0, row[0]!)];
      return { name: categoryOf(row[0]!), value: row[1], filters, itemStyle: { color: theme.series[slots.get(categoryOf(row[0]!))!], ...dim(filters) } };
    });
    if (rest > 0) data.push({ name: OTHER, value: rest, itemStyle: { color: theme.other, ...(selection && { opacity: 0.3 }) } });
    return {
      option: {
        ...base,
        tooltip: { ...tooltip, trigger: "item", valueFormatter: (value: Cell) => formatValue(value, formats[0]!) },
        legend: { ...legend, type: "scroll", orient: "vertical", top: "middle", left: "62%" },
        series: [{
          type: "pie", radius: ["52%", "86%"], center: ["31%", "50%"], data,
          itemStyle: { borderColor: theme.surface, borderWidth: 2, borderRadius: 4 },
          label: { show: true, position: "inside", color: "#ffffff", fontSize: 11, formatter: ({ percent }: { percent: number }) => (percent >= 8 ? `${Math.round(percent)}%` : "") },
          labelLine: { show: false },
          emphasis: { scale: false },
        }],
      },
    };
  }

  if (visual.type === "scatter") {
    const data = result.rows.filter((row) => row[1] !== null && row[2] !== null).map((row): Mark => {
      const filters = [filterFor(0, row[0]!)];
      return { name: categoryOf(row[0]!), value: [row[1], row[2]], filters, itemStyle: dim(filters) };
    });
    const numberAxis = (index: number) => ({
      type: "value", scale: true, name: names[index], nameLocation: "middle", nameTextStyle: textStyle,
      axisLabel: { ...textStyle, hideOverlap: true, formatter: (value: number) => formatValue(value, formats[index]!, true) },
      splitLine: { lineStyle: { color: theme.grid } }, axisLine: { show: false },
    });
    return {
      option: {
        ...base,
        grid: { left: 24, right: 20, top: 30, bottom: 24, containLabel: true },
        tooltip: {
          ...tooltip, trigger: "item", renderMode: "richText",
          formatter: ({ name, value }: { name: string; value: number[] }) =>
            `${name}\n${names[0]}: ${formatValue(value[0], formats[0]!)}\n${names[1]}: ${formatValue(value[1], formats[1]!)}`,
        },
        xAxis: { ...numberAxis(0), nameGap: 28 },
        yAxis: { ...numberAxis(1), nameGap: 8, nameLocation: "end", nameTextStyle: { ...textStyle, align: "left" } },
        series: [{ type: "scatter", symbolSize: 11, data, itemStyle: { color: theme.series[0], borderColor: theme.surface, borderWidth: 2 } }],
      },
    };
  }

  // Columns, bars, lines and areas.
  const date = first && findColumn(model, first.table, first.column)?.type === "date";
  const horizontal = visual.type === "bar";
  const linear = visual.type === "line" || visual.type === "area";
  const key = (value: Cell | undefined) => JSON.stringify(value ?? null);
  let categories = [...new Map(result.rows.map((row) => [key(row[0]), row[0]!])).values()];
  if (date && visual.sort !== "value_desc" && visual.sort !== "value_asc") {
    const blanks = categories.filter((value) => value === null);
    categories = [...fillPeriods(categories.filter((value) => value !== null) as string[], first.grain ?? "day"), ...blanks];
  }

  type Line = { name: string; color: string; format: Format; panel: number; cells: Map<string, { value: number | null; filters?: Filter[] }> };
  const lines: Line[] = [];
  let note: string | undefined;
  const stack = visual.stacked && visual.type !== "line" && result.additive.every(Boolean);

  if (second) {
    const totals = new Map<string, { value: Cell; total: number }>();
    const categoryTotals = new Map<string, number>();
    for (const [category, member, amount] of result.rows) {
      const entry = totals.get(key(member)) ?? { value: member!, total: 0 };
      entry.total += Math.abs(Number(amount ?? 0));
      totals.set(key(member), entry);
      categoryTotals.set(key(category), (categoryTotals.get(key(category)) ?? 0) + Number(amount ?? 0));
    }
    const bySize = [...totals.values()].sort((a, b) => b.total - a.total);
    const label = (value: Cell) => formatDimension(model, second, value);
    const slots = colorSlots(`${second.table}.${second.column}.${second.grain ?? ""}`, bySize.slice(0, bySize.length > 8 ? 7 : 8).map((item) => label(item.value)));
    // Slot order keeps the checked color order between neighbours in a stack.
    const members = bySize.filter((item) => slots.has(label(item.value))).sort((a, b) => slots.get(label(a.value))! - slots.get(label(b.value))!);
    for (const { value } of members) {
      const cells: Line["cells"] = new Map();
      for (const row of result.rows) {
        if (key(row[1]) === key(value)) cells.set(key(row[0]), { value: row[2] as number | null, filters: [filterFor(0, row[0]!), filterFor(1, value)] });
      }
      lines.push({ name: label(value), color: theme.series[slots.get(label(value))!]!, format: formats[0]!, panel: 0, cells });
    }
    const left = bySize.length - members.length;
    if (left > 0 && result.additive[0]) {
      const cells: Line["cells"] = new Map();
      for (const row of result.rows) {
        if (slots.has(label(row[1]!))) continue;
        cells.set(key(row[0]), { value: (cells.get(key(row[0]))?.value ?? 0) + Number(row[2] ?? 0) });
      }
      lines.push({ name: `${OTHER} (${left})`, color: theme.other, format: formats[0]!, panel: 0, cells });
    } else if (left > 0) {
      note = `${left} smaller ${left === 1 ? "item isn't" : "items aren't"} shown.`;
    }
    const sort = visual.sort === "auto" ? (findColumn(model, first!.table, first!.column)?.type === "text" ? "value_desc" : "category") : visual.sort;
    if (sort !== "category" && result.additive[0]) {
      const direction = sort === "value_desc" ? -1 : 1;
      categories.sort((a, b) => direction * ((categoryTotals.get(key(a)) ?? 0) - (categoryTotals.get(key(b)) ?? 0)));
    }
  } else {
    // Values in different units get their own panel, never a second axis on the same plot.
    const units = [...new Set(formats)];
    values.forEach((_, i) => {
      const cells: Line["cells"] = new Map();
      for (const row of result.rows) cells.set(key(row[0]), { value: row[i + 1] as number | null, filters: [filterFor(0, row[0]!)] });
      lines.push({ name: names[i]!, color: theme.series[i]!, format: formats[i]!, panel: units.indexOf(formats[i]!), cells });
    });
  }

  const panels = Math.max(...lines.map((line) => line.panel), 0) + 1;
  const showLegend = lines.length > 1;
  const top = showLegend ? 32 : 12;
  const grids: object[] = Array.from({ length: panels }, (_, i) =>
    horizontal
      ? { left: `${(i * 100) / panels}%`, width: `${100 / panels - 4}%`, top, bottom: 4, containLabel: true }
      : { left: 4, right: 12, top: `${14 + (i * 84) / panels}%`, height: `${84 / panels - 9}%`, containLabel: true },
  );
  if (panels === 1) grids[0] = { left: 4, right: horizontal ? 52 : 16, top, bottom: 4, containLabel: true };

  const categoryAxis = (i: number) => ({
    type: "category", gridIndex: i, data: categories.map(categoryOf), inverse: horizontal, boundaryGap: !linear,
    axisLabel: { ...textStyle, show: horizontal || i === panels - 1, hideOverlap: true, ...(horizontal && { width: 130, overflow: "truncate" }) },
    axisTick: { show: false }, axisLine: { lineStyle: { color: theme.axis } },
  });
  const labelled = !second && categories.length <= 14 && !linear && values.length === 1;
  const valueAxis = (i: number) => ({
    type: "value", gridIndex: i, splitNumber: 4, axisLine: { show: false },
    axisLabel: { ...textStyle, show: !(labelled && horizontal), hideOverlap: true, formatter: (value: number) => formatValue(value, lines.find((line) => line.panel === i)?.format ?? "number", true) },
    splitLine: { show: !(labelled && horizontal), lineStyle: { color: theme.grid } },
  });
  const indexes = Array.from({ length: panels }, (_, i) => i);
  const axes = horizontal
    ? { xAxis: indexes.map(valueAxis), yAxis: indexes.map(categoryAxis) }
    : { xAxis: indexes.map(categoryAxis), yAxis: indexes.map(valueAxis) };

  const series = lines.map((line) => {
    const data = categories.map((category): Mark => {
      const cell = line.cells.get(key(category));
      return { value: cell?.value ?? null, filters: cell?.filters, itemStyle: cell?.filters ? dim(cell.filters) : selection ? { opacity: 0.3 } : {} };
    });
    const common = {
      name: line.name, data, xAxisIndex: line.panel, yAxisIndex: line.panel,
      tooltip: { valueFormatter: (value: Cell) => formatValue(value, line.format) || "–" },
      ...(stack && { stack: `panel${line.panel}` }),
    };
    if (linear) {
      return {
        ...common, type: "line", symbol: "circle", symbolSize: 9, showSymbol: Boolean(selection) || categories.length <= 2,
        lineStyle: { width: 2, color: line.color }, itemStyle: { color: line.color, borderColor: theme.surface, borderWidth: 2 },
        triggerLineEvent: false, emphasis: { disabled: false, scale: 1.2 },
        ...(visual.type === "area" && { areaStyle: { color: line.color, opacity: stack && lines.length > 1 ? 0.35 : 0.12 } }),
      };
    }
    return {
      ...common, type: "bar", barMaxWidth: 24, barGap: "10%", barCategoryGap: "28%",
      itemStyle: {
        color: line.color, borderColor: theme.surface, borderWidth: stack && lines.length > 1 ? 1 : 0,
        ...(!(stack && lines.length > 1) && { borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] }),
      },
      label: {
        show: labelled, position: horizontal ? "right" : "top", color: theme.muted, fontSize: 11,
        formatter: ({ value }: { value: Cell }) => (value === null ? "" : formatValue(value, line.format, true)),
      },
      labelLayout: { hideOverlap: true },
    };
  });

  return {
    note,
    option: {
      ...base, ...axes, series, grid: grids,
      ...(showLegend && { legend }),
      ...(panels > 1 && { axisPointer: { link: [{ [horizontal ? "yAxisIndex" : "xAxisIndex"]: "all" }] } }),
      tooltip: { ...tooltip, trigger: "axis", axisPointer: linear ? { type: "line", lineStyle: { color: theme.axis, type: "solid" } } : { type: "shadow", shadowStyle: { opacity: 0.12 } } },
    },
  };
}

function nearestMark(instance: echarts.ECharts, x: number, y: number): Mark | undefined {
  const { series } = instance.getOption() as { series: { data: Mark[]; xAxisIndex: number; stack?: string }[] };
  const stacked = new Map<string, number>();
  let best: Mark | undefined;
  let distance = Infinity;
  for (const { data, xAxisIndex: panel, stack } of series) {
    if (!instance.containPixel({ gridIndex: panel }, [x, y])) continue;
    const index = Math.round(instance.convertFromPixel({ gridIndex: panel }, [x, y])[0]!);
    const mark = data[index];
    if (!mark || mark.value === null) continue;
    const height = Number(mark.value) + (stack ? (stacked.get(stack) ?? 0) : 0);
    if (stack) stacked.set(stack, height);
    const away = Math.abs(instance.convertToPixel({ gridIndex: panel }, [index, height])[1]! - y);
    if (away < distance) [best, distance] = [mark, away];
  }
  return best;
}

export function Chart(props: Input & { label: string; onSelect?: (filters: Filter[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts>(null);
  const theme = CHART_THEMES[useThemeName()];
  const { visual, drill, result, model, measures, selection, onSelect, label } = props;
  const { option, note } = buildOption({ visual, drill, result, model, measures, selection }, theme);
  const linear = visual.type === "line" || visual.type === "area";
  const dimensions = shownDimensions(visual, drill).map((field) => dimensionLabel(model, field)).join(" and ");

  useEffect(() => {
    const instance = echarts.init(box.current!, undefined, { renderer: "svg" });
    chart.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(box.current!);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    // A chart made as printing starts would be caught partway through its opening animation.
    chart.current?.setOption(isPrinting() ? { ...option, animation: false } : option, { notMerge: true });
    // The library draws on the next frame, and the browser may not wait for one before printing.
    if (isPrinting()) chart.current?.getZr().flush();
  });

  useEffect(() => {
    const instance = chart.current;
    if (!instance || !onSelect) return;
    const click = (event: { data?: unknown }) => {
      const filters = (event.data as Mark | undefined)?.filters;
      if (filters) onSelect(filters);
    };
    // A point on a line is hard to hit, so a click anywhere in the plot takes the nearest one.
    const nearest = (event: { offsetX: number; offsetY: number }) => {
      const mark = nearestMark(instance, event.offsetX, event.offsetY);
      if (mark?.filters) onSelect(mark.filters);
    };
    if (!linear) {
      instance.on("click", click);
      // The chart may be gone by now.
      return () => void (instance.isDisposed() || instance.off("click", click));
    }
    const surface = instance.getZr();
    surface.on("click", nearest);
    // The chart may be gone by now, and its surface with it.
    return () => void (instance.isDisposed() || surface.off("click", nearest));
  }, [onSelect, linear]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={box} role="img" aria-label={`${label}. Chart by ${dimensions || "total"}. The menu can show it as a table.`} className="min-h-0 flex-1" />
      {note && <p className="shrink-0 text-xs text-muted">{note}</p>}
    </div>
  );
}
