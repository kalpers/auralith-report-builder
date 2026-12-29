"use client";

import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  AreaChart, BarChart3, BarChartHorizontal, ChartLine, ChartScatter, Donut, Filter as FilterIcon, Grid3x3, TableProperties, SquareSigma, Table2, TextCursor, X,
} from "lucide-react";

import { findColumn, type Model } from "@/modules/model/types";
import {
  addToWell, changeType, choiceOf, dimensionLabel, isChart, isPivot, isShaded, showsTotals, shownDimensions, toDimension, valueLabel, visualTitle, wellsOf, type VisualChoice, type Well, type WellName,
} from "@/modules/reports/build";
import {
  AGGREGATIONS, GRAINS, type Aggregation, type Filter, type Grain, type Measure, type Page, type Sort, type Source, type Visual,
} from "@/modules/reports/definition";

import { FieldPicker } from "./field-picker";
import { FilterChoice, newFilter } from "./filter-choice";
import { describeFilter, GRAIN_LABELS } from "./format";

const TYPES: [VisualChoice, string, typeof Donut][] = [
  ["column", "Column chart", BarChart3],
  ["bar", "Bar chart", BarChartHorizontal],
  ["line", "Line chart", ChartLine],
  ["area", "Area chart", AreaChart],
  ["donut", "Donut chart", Donut],
  ["scatter", "Scatter chart", ChartScatter],
  ["card", "Number card", SquareSigma],
  ["table", "Table", Table2],
  ["matrix", "Matrix", Grid3x3],
  ["pivot", "Pivot table", TableProperties],
  ["slicer", "Slicer", FilterIcon],
  ["text", "Text", TextCursor],
];
const AGG_NAMES: Record<Aggregation, string> = { sum: "Sum", avg: "Average", min: "Lowest", max: "Highest", count: "Count", count_distinct: "Count unique" };

type Props = {
  model: Model;
  measures: Measure[];
  source: Source;
  page: Page;
  visual?: Visual;
  onVisual: (change: (visual: Visual) => Visual, key?: string) => void;
  onPage: (change: (page: Page) => Page, key?: string) => void;
  onNew: (type: VisualChoice) => void;
};

/** Also the most the report format takes. */
export const MOST_FILTERS = 20;

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3">
      <div className="mb-2 flex min-h-6 items-center justify-between">
        <h3 className="heading">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function TypeButton({ type, label, Icon, active, onClick }: { type: VisualChoice; label: string; Icon: typeof Donut; active: boolean; onClick: () => void }) {
  const { setNodeRef, listeners } = useDraggable({ id: `type:${type}`, data: { kind: "type", type, label } });
  return (
    <button
      ref={setNodeRef} {...listeners} type="button" aria-label={label} title={label} aria-pressed={active} onClick={onClick}
      className={`flex h-9 touch-none items-center justify-center rounded-md ${active ? "bg-accent text-on-accent" : "text-muted hover:bg-hover hover:text-fg"}`}
    >
      <Icon size={18} aria-hidden />
    </button>
  );
}

function Chip({ visual, well, index, label, choice, onRemove }: {
  visual: Visual; well: WellName; index: number; label: string; choice?: React.ReactNode; onRemove: () => void;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `chip:${visual.id}:${well}:${index}`, data: { kind: "chip", well, index, label } });
  return (
    <li className={`flex items-center gap-1 rounded-md border border-line bg-raised pr-0.5 pl-2 ${isDragging ? "opacity-40" : ""}`}>
      <span ref={setNodeRef} {...listeners} className="min-w-0 flex-1 cursor-grab touch-none truncate py-1 text-sm" title={label}>{label}</span>
      {choice}
      <button type="button" className="icon-button h-6 w-6" aria-label={`Remove ${label}`} onClick={onRemove}>
        <X size={13} aria-hidden />
      </button>
    </li>
  );
}

const small = "max-w-28 rounded bg-hover px-1 py-0.5 text-xs text-muted";

function WellBox({ well, visual, model, measures, onVisual }: { well: Well; visual: Visual; model: Model; measures: Measure[]; onVisual: Props["onVisual"] }) {
  const { setNodeRef, isOver, active } = useDroppable({ id: `well:${well.name}`, data: { to: "well", well: well.name } });
  const dragging = active && active.data.current?.kind !== "type";
  const remove = (index: number) => onVisual((now) => ({ ...now, [well.name]: now[well.name].filter((_, i) => i !== index) }));
  const count = visual[well.name].length;
  return (
    <div className="mb-3 last:mb-0">
      <div className="mb-1 flex items-center justify-between">
        <h4 className="text-xs font-medium">{well.label}</h4>
        <FieldPicker
          label={`${count > 0 && count >= well.max ? "Replace the last field in" : "Add a field to"} ${well.label}`}
          model={model} measures={well.name === "values" ? measures : undefined} disabled={well.max < 1}
          isUsed={(item) => addToWell(model, visual, well.name, item)[well.name] === visual[well.name]}
          onPick={(item) => onVisual((now) => addToWell(model, now, well.name, item))}
        />
      </div>
      <ul ref={setNodeRef} aria-label={well.label} className={`min-h-9 space-y-1 rounded-md border border-dashed p-1 ${isOver ? "border-accent bg-accent-soft" : dragging ? "border-accent" : "border-control/50"}`}>
        {well.name === "values"
          ? visual.values.map((value, i) => {
              const label = valueLabel(model, measures, value);
              const number = value.type === "column" && findColumn(model, value.table, value.column)?.type === "number";
              const set = (agg: Aggregation) =>
                onVisual((now) => ({ ...now, values: now.values.map((item, at) => (at === i && item.type === "column" ? { ...item, agg } : item)) }));
              return (
                <Chip
                  key={`${i}:${JSON.stringify(value)}`} visual={visual} well={well.name} index={i} label={label} onRemove={() => remove(i)}
                  choice={value.type === "column" && value.column !== "*" && (
                    <select className={small} aria-label={`How to total ${label}`} value={value.agg} onChange={(event) => set(event.target.value as Aggregation)}>
                      {AGGREGATIONS.filter((agg) => number || agg.startsWith("count")).map((agg) => <option key={agg} value={agg}>{AGG_NAMES[agg]}</option>)}
                    </select>
                  )}
                />
              );
            })
          : visual[well.name].map((field, i) => {
              const label = dimensionLabel(model, field);
              const isDate = findColumn(model, field.table, field.column)?.type === "date";
              const set = (grain: Grain) =>
                onVisual((now) => ({ ...now, [well.name]: now[well.name as "category"].map((item, at) => (at === i ? { ...item, grain } : item)) }));
              return (
                <Chip
                  key={`${i}:${JSON.stringify(field)}`} visual={visual} well={well.name} index={i} label={label} onRemove={() => remove(i)}
                  choice={isDate && visual.type !== "slicer" && (
                    <select className={small} aria-label={`Show ${label} by`} value={field.grain ?? "day"} onChange={(event) => set(event.target.value as Grain)}>
                      {GRAINS.map((grain) => <option key={grain} value={grain}>{GRAIN_LABELS[grain]}</option>)}
                    </select>
                  )}
                />
              );
            })}
        {!count && <li className="px-1.5 py-1 text-xs text-muted">{well.hint}</li>}
      </ul>
      {count > 0 && well.name === "category" && isChart(visual.type) && <p className="mt-1 text-xs text-muted">{well.hint}</p>}
      {count > well.max && <p className="mt-1 text-xs text-muted">{well.max ? `Only the first ${well.max === 1 ? "one is" : `${well.max} are`} used here.` : "These aren't used: the rows already have every field a pivot table can have."}</p>}
    </div>
  );
}

function AddFilter({ on, filters, model, onChange }: { on: string; filters: Filter[]; model: Model; onChange: (filters: Filter[]) => void }) {
  return (
    <FieldPicker
      label={`Add a filter on this ${on}`} model={model} disabled={filters.length >= MOST_FILTERS}
      onPick={(item) => {
        const field = toDimension(model, item);
        if (field) onChange([...filters, newFilter(model, field)]);
      }}
    />
  );
}

function Filters({ to, filters, model, source, onChange }: { to: "visual" | "page"; filters: Filter[]; model: Model; source: Source; onChange: (filters: Filter[], key?: string) => void }) {
  const { setNodeRef, isOver, active } = useDroppable({ id: `filters:${to}`, data: { to: "filters", scope: to } });
  const dragging = active?.data.current?.kind === "field" && active.data.current.item.kind === "column";
  return (
    <div ref={setNodeRef} className={`min-h-9 space-y-1.5 rounded-md border border-dashed p-1 ${isOver ? "border-accent bg-accent-soft" : dragging ? "border-accent" : "border-control/50"}`}>
      {filters.map((filter, i) => {
        const label = dimensionLabel(model, filter.field);
        return (
          <details key={`${i}:${filter.field.table}.${filter.field.column}`} open={filters.length === 1 || undefined} className="rounded-md border border-line bg-raised">
            <summary className="flex items-center gap-1 py-0.5 pr-0.5 pl-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate">{label}</span>
                <span className="block truncate text-xs text-muted">{describeFilter(model, filter)}</span>
              </span>
              <button type="button" className="icon-button h-6 w-6" aria-label={`Remove the ${label} filter`} onClick={() => onChange(filters.filter((_, at) => at !== i))}>
                <X size={13} aria-hidden />
              </button>
            </summary>
            <div className="flex max-h-56 flex-col border-t border-line p-2">
              <FilterChoice source={source} model={model} filter={filter} onChange={(next) => onChange(filters.map((item, at) => (at === i ? next : item)), `filter:${to}:${i}`)} />
            </div>
          </details>
        );
      })}
      {!filters.length && <p className="px-1.5 py-1 text-xs text-muted">Drop or add a field to filter by it</p>}
    </div>
  );
}

export function BuildPanel({ model, measures, source, page, visual, onVisual, onPage, onNew }: Props) {
  const charted = visual && isChart(visual.type);
  const pageFilters = (
    <Section title="Filters on this page" action={<AddFilter on="page" filters={page.filters} model={model} onChange={(filters) => onPage((now) => ({ ...now, filters }))} />}>
      <Filters to="page" source={source} filters={page.filters} model={model} onChange={(filters, key) => onPage((now) => ({ ...now, filters }), key)} />
    </Section>
  );
  return (
    <aside aria-label="Build" className="no-print w-72 shrink-0 overflow-y-auto border-l border-line bg-sidebar">
      <Section title={visual ? "Visual type" : "Add a visual"}>
        <div className="grid grid-cols-6 gap-1">
          {TYPES.map(([type, label, Icon]) => (
            <TypeButton
              key={type} type={type} label={label} Icon={Icon} active={visual !== undefined && choiceOf(visual) === type}
              onClick={() => (visual ? onVisual((now) => changeType(now, type)) : onNew(type))}
            />
          ))}
        </div>
      </Section>

      {!visual && (
        <>
          <p className="border-b border-line px-4 py-3 text-sm text-muted">Drag a field onto the page to start a visual. Drop it on a visual to add to it. Click a visual to change it, or to choose its fields from a list.</p>
          {pageFilters}
        </>
      )}

      {visual && (
        <>
          {visual.type === "text" ? (
            <Section title="Text">
              <textarea
                className="input h-40 resize-y py-1.5" aria-label="Text" maxLength={5000} value={visual.text ?? ""}
                onChange={(event) => onVisual((now) => ({ ...now, text: event.target.value }), `text:${visual.id}`)}
              />
            </Section>
          ) : (
            <Section title="Fields">
              {wellsOf(visual).map((well) => <WellBox key={well.name} well={well} visual={visual} model={model} measures={measures} onVisual={onVisual} />)}
            </Section>
          )}

          {visual.type !== "text" && (
            <Section title="Look">
              <label className="mb-2 block text-xs text-muted">
                Title
                <input
                  className="input mt-1 text-fg" maxLength={200} value={visual.title ?? ""} placeholder={visualTitle(model, measures, { ...visual, title: undefined })}
                  onChange={(event) => onVisual((now) => ({ ...now, title: event.target.value || undefined }), `title:${visual.id}`)}
                />
              </label>
              {(charted || visual.type === "table" || isPivot(visual)) && (
                <div className="flex gap-2">
                  <label className="flex-1 text-xs text-muted">
                    Order
                    <select className="input mt-1 text-fg" value={visual.sort} onChange={(event) => onVisual((now) => ({ ...now, sort: event.target.value as Sort }))}>
                      <option value="auto">Automatic</option>
                      <option value="category">By name or date</option>
                      <option value="value_desc">Largest first</option>
                      <option value="value_asc">Smallest first</option>
                    </select>
                  </label>
                  {charted && shownDimensions(visual, []).length === 1 && (
                    <label className="w-20 text-xs text-muted">
                      Show only
                      <input
                        type="number" min={1} max={1000} placeholder="All" className="input mt-1 text-fg" value={visual.topN ?? ""}
                        onChange={(event) => {
                          const topN = Math.trunc(Number(event.target.value));
                          onVisual((now) => ({ ...now, topN: topN >= 1 ? Math.min(topN, 1000) : undefined }), `top:${visual.id}`);
                        }}
                      />
                    </label>
                  )}
                </div>
              )}
              {["column", "bar", "area"].includes(visual.type) && (visual.series.length > 0 || visual.values.length > 1) && (
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-accent" checked={visual.stacked} onChange={(event) => onVisual((now) => ({ ...now, stacked: event.target.checked }))} />
                  Stack values that add up
                </label>
              )}
              {visual.type === "matrix" && ([["totals", isPivot(visual) ? "Show totals" : "Show totals and subtotals", showsTotals(visual)], ["shaded", "Shade larger numbers", isShaded(visual)]] as const).map(([name, label, checked]) => (
                <label key={name} className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-accent" checked={checked} onChange={(event) => onVisual((now) => ({ ...now, [name]: event.target.checked }), `${name}:${visual.id}`)} />
                  {label}
                </label>
              ))}
            </Section>
          )}
          {visual.type !== "text" && visual.type !== "slicer" && (
            <Section title="Filters on this visual" action={<AddFilter on="visual" filters={visual.filters} model={model} onChange={(filters) => onVisual((now) => ({ ...now, filters }))} />}>
              <Filters to="visual" source={source} filters={visual.filters} model={model} onChange={(filters, key) => onVisual((now) => ({ ...now, filters }), key && `${key}:${visual.id}`)} />
            </Section>
          )}
          {pageFilters}
        </>
      )}
    </aside>
  );
}
