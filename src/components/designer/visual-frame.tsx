"use client";

import { useDroppable } from "@dnd-kit/core";
import { BarChart3, Code2, Copy, Download, Ellipsis, Lightbulb, Table2, Trash2, Undo2, X, ZoomIn } from "lucide-react";
import { useState } from "react";

import { findColumn } from "@/modules/model/types";
import type { QueryResult } from "@/modules/query/run";
import { dimensionLabel, isChart, shownDimensions, shownValues, valueLabel, visualQuery, visualTitle } from "@/modules/reports/build";

import { post } from "./data";
import { describeFilter, downloadCsv, toCsv, valueFormat } from "./format";
import { dragRect, type Guide, type Handle, type Rect } from "./layout";
import { Menu, type MenuItem } from "./overlays";
import { VisualBody, type BodyProps } from "./visual-body";

type Props = Omit<BodyProps, "asTable"> & {
  editing: boolean;
  /** On narrow screens visuals go one under the other instead of at their place. */
  stacked: boolean;
  chosen: boolean;
  order: number;
  scale: number;
  others: Rect[];
  onChoose: () => void;
  onMove: (rect: Rect) => void;
  onGuides: (guides: Guide[]) => void;
  onDrill: (filters: BodyProps["drill"]) => void;
  onClearSelection: () => void;
  onExplain: () => void;
  onShowSql: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
};

const HANDLES: [Handle, string][] = [
  ["n", "inset-x-2 -top-1 h-2 cursor-ns-resize"],
  ["s", "inset-x-2 -bottom-1 h-2 cursor-ns-resize"],
  ["w", "inset-y-2 -left-1 w-2 cursor-ew-resize"],
  ["e", "inset-y-2 -right-1 w-2 cursor-ew-resize"],
  ["nw", "-top-1.5 -left-1.5 h-3 w-3 cursor-nwse-resize"],
  ["se", "-right-1.5 -bottom-1.5 h-3 w-3 cursor-nwse-resize"],
  ["ne", "-top-1.5 -right-1.5 h-3 w-3 cursor-nesw-resize"],
  ["sw", "-bottom-1.5 -left-1.5 h-3 w-3 cursor-nesw-resize"],
];

export function VisualFrame(props: Props) {
  const {
    visual, model, measures, filters, drill, selection, editing, stacked, chosen, order, scale, others,
    onChoose, onMove, onGuides, onDrill, onClearSelection, onExplain, onShowSql, onDuplicate, onDelete,
  } = props;
  const [asTable, setAsTable] = useState(false);
  const [live, setLive] = useState<Rect>();
  const [gesture, setGesture] = useState<{ handle: Handle; x: number; y: number; start: Rect }>();
  const { setNodeRef, isOver } = useDroppable({ id: `visual:${visual.id}`, data: { to: "visual", id: visual.id, order }, disabled: !editing });

  const rect = live ?? visual;
  const title = visualTitle(model, measures, visual, drill);
  const first = shownDimensions(visual, drill)[0];
  const hasData = visual.type !== "slicer" && visual.type !== "text";
  const canDrill = isChart(visual.type) && drill.length < visual.category.length - 1;
  const isTime =
    hasData && visual.type !== "scatter" && first !== undefined && first.grain !== "weekday" && first.grain !== "month_name" &&
    findColumn(model, first.table, first.column)?.type === "date";

  const start = (handle: Handle) => (event: React.PointerEvent) => {
    if (!editing || stacked || event.button !== 0 || (event.target as Element).closest("button, input, select, a")) return;
    event.preventDefault();
    event.stopPropagation();
    onChoose();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    setGesture({ handle, x: event.clientX, y: event.clientY, start: { x: visual.x, y: visual.y, w: visual.w, h: visual.h } });
  };
  const track = (event: React.PointerEvent) => {
    if (!gesture) return;
    const dx = (event.clientX - gesture.x) / scale;
    const dy = (event.clientY - gesture.y) / scale;
    if (!live && Math.hypot(dx, dy) < 3) return;
    const result = dragRect(gesture.start, gesture.handle, dx, dy, others);
    setLive(result.rect);
    onGuides(result.guides);
  };
  const finish = (event: React.PointerEvent) => {
    if (!gesture) return;
    setGesture(undefined);
    onGuides([]);
    setLive(undefined);
    if (live && event.type === "pointerup") onMove(live);
  };
  const drag = (handle: Handle) => ({ onPointerDown: start(handle), onPointerMove: track, onPointerUp: finish, onPointerCancel: finish });

  const exportCsv = async () => {
    const spec = visualQuery(model, visual, drill, filters, measures);
    if (!spec) return;
    try {
      const result = await post<QueryResult>("/api/query", { ...spec, source: props.source, limit: 10_000 });
      const dimensions = shownDimensions(visual, drill);
      const values = shownValues(visual);
      const header = [...dimensions.map((field) => dimensionLabel(model, field)), ...values.map((value) => valueLabel(model, measures, value))];
      downloadCsv(title, toCsv(model, { header, dimensions, formats: values.map((value) => valueFormat(measures, value)) }, result.rows));
      if (result.truncated) alert("The file holds the first 10,000 rows. Add a filter to get the rest.");
    } catch (error) {
      alert((error as Error).message);
    }
  };

  const icon = (Icon: typeof Copy) => <Icon size={15} aria-hidden />;
  const items: MenuItem[] = [];
  if (isTime && visual.values.length) items.push({ label: "Explain a change", icon: icon(Lightbulb), onSelect: onExplain });
  if (hasData) {
    if (!["table", "card", "matrix"].includes(visual.type)) {
      items.push({ label: asTable ? "Show as a chart" : "Show as a table", icon: icon(asTable ? BarChart3 : Table2), onSelect: () => setAsTable(!asTable) });
    }
    items.push({ label: "Download as CSV", icon: icon(Download), onSelect: () => void exportCsv() });
    if ("dataSourceId" in props.source) items.push({ label: "Show the SQL", icon: icon(Code2), onSelect: onShowSql });
  }
  if (editing) {
    items.push({ label: "Duplicate", icon: icon(Copy), onSelect: onDuplicate }, { label: "Delete", icon: icon(Trash2), onSelect: onDelete, danger: true });
  }

  const plain = visual.type === "text";
  return (
    <section
      ref={setNodeRef}
      aria-label={title}
      data-visual={visual.id}
      tabIndex={editing ? 0 : undefined}
      onFocus={(event) => editing && event.target === event.currentTarget && !chosen && onChoose()}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (editing && !chosen) onChoose();
      }}
      style={stacked ? { height: visual.h } : { left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: live ? 1000 : undefined }}
      className={`group flex flex-col rounded-lg ${stacked ? "relative" : "absolute"} ${plain ? "" : "border border-line bg-raised"} ${live ? "opacity-85 shadow-xl" : ""} ${
        isOver ? "outline-2 outline-accent outline-dashed" : chosen && editing ? "outline-2 outline-accent" : plain && editing ? "hover:outline-1 hover:outline-line" : ""
      }`}
    >
      <header
        {...drag("move")}
        className={`flex h-9 shrink-0 items-center gap-1 pr-1 pl-3 ${editing && !stacked ? "cursor-move touch-none" : ""} ${plain ? `h-6 ${editing ? "opacity-0 group-hover:opacity-100 focus-within:opacity-100" : "hidden"}` : ""}`}
      >
        {drill.length > 0 && (
          <button type="button" className="icon-button -ml-1.5 h-7 w-7" aria-label="Back up one level" title="Back up one level" onClick={() => onDrill(drill.slice(0, -1))}>
            <Undo2 size={15} aria-hidden />
          </button>
        )}
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">
          {!plain && title}
          {drill.length > 0 && <span className="font-normal text-muted"> in {drill.map((filter) => describeFilter(model, filter)).join(", ")}</span>}
        </h3>
        {items.length > 0 && (
          <span className="no-print opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
            <Menu label={`Options for ${title}`} icon={<Ellipsis size={17} aria-hidden />} items={items} />
          </span>
        )}
      </header>
      {selection && (
        <div className="no-print mx-3 mb-1 flex shrink-0 items-center gap-1 rounded-md bg-accent-soft py-0.5 pr-0.5 pl-2 text-xs">
          <span className="min-w-0 flex-1 truncate font-medium">{selection.map((filter) => describeFilter(model, filter)).join(", ")}</span>
          {canDrill && (
            <button type="button" className="flex h-6 items-center gap-1 rounded px-1.5 font-medium hover:bg-hover" onClick={() => onDrill([...drill, selection[0]!])}>
              <ZoomIn size={13} aria-hidden /> Drill down
            </button>
          )}
          {isTime && visual.type !== "matrix" && (
            <button type="button" className="flex h-6 items-center gap-1 rounded px-1.5 font-medium hover:bg-hover" onClick={onExplain}>
              <Lightbulb size={13} aria-hidden /> Explain
            </button>
          )}
          <button type="button" className="icon-button h-6 w-6" aria-label="Clear the selection" onClick={onClearSelection}>
            <X size={13} aria-hidden />
          </button>
        </div>
      )}
      <div className={`min-h-0 flex-1 px-3 ${plain ? "" : "pb-2.5"}`}>
        <VisualBody {...props} asTable={asTable} />
      </div>
      {editing && !stacked && chosen && HANDLES.map(([handle, position]) => (
        <span key={handle} {...drag(handle)} aria-hidden className={`no-print absolute touch-none ${position} ${handle.length === 2 ? "rounded-full border-2 border-accent bg-raised" : ""}`} />
      ))}
    </section>
  );
}
