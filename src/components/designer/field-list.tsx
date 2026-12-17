"use client";

import { useDraggable } from "@dnd-kit/core";
import { Calendar, ChevronRight, Hash, KeyRound, Pencil, Plus, RefreshCw, Rows3, Sigma, ToggleLeft, Type } from "lucide-react";
import { useState } from "react";

import { offeredTables, type ColumnType, type Model } from "@/modules/model/types";
import type { FieldItem } from "@/modules/reports/build";
import type { Measure } from "@/modules/reports/definition";

export const TYPE_ICONS: Record<ColumnType, typeof Hash> = { text: Type, number: Hash, date: Calendar, boolean: ToggleLeft, other: KeyRound };

type Props = {
  model: Model;
  measures: Measure[];
  /** The database the fields come from. */
  database: string;
  onAdd: (item: FieldItem) => void;
  onMeasure: (measure?: Measure) => void;
  onRefresh: () => Promise<void>;
};

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

function Field({ item, label, about = [], Icon, onAdd, children }: {
  item: FieldItem; label: string; about?: (string | undefined)[]; Icon: typeof Hash; onAdd: Props["onAdd"]; children?: React.ReactNode;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `field:${JSON.stringify(item)}`, data: { kind: "field", item, label } });
  return (
    <li className={`group/field flex items-center rounded-md hover:bg-hover ${isDragging ? "opacity-40" : ""}`}>
      <button
        ref={setNodeRef} {...listeners} type="button" onClick={() => onAdd(item)}
        title={[label, ...about, "Drag it onto the page, or click to add it"].filter((part) => part !== undefined).map(sentence).join(" ")}
        className="flex min-w-0 flex-1 touch-none items-center gap-2 px-2 py-1 text-left text-sm"
      >
        <Icon size={14} className="shrink-0 text-muted" aria-hidden />
        <span className="truncate">{label}</span>
      </button>
      {children}
    </li>
  );
}

export function FieldList({ model, measures, database, onAdd, onMeasure, onRefresh }: Props) {
  const [search, setSearch] = useState("");
  const [showKeys, setShowKeys] = useState(false);
  const [busy, setBusy] = useState(false);
  const wanted = search.trim().toLowerCase();
  const matches = (...names: string[]) => names.some((name) => name.toLowerCase().includes(wanted));

  const offered = offeredTables(model);
  const tables = offered
    .map((table) => ({
      table,
      columns: table.columns.filter((column) => (showKeys || !column.isKey) && (!wanted || matches(column.label, column.name, column.description ?? "", table.label))),
    }))
    .filter(({ table, columns }) => columns.length > 0 || !wanted || matches(table.label));

  return (
    <aside aria-label="Fields" className="no-print flex w-60 shrink-0 flex-col border-r border-line bg-sidebar">
      <div className="flex items-center justify-between py-2 pr-2 pl-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Fields</h2>
          <p className="truncate text-xs text-muted" title={`Database: ${database}`}>{database}</p>
        </div>
        <button
          type="button" className="icon-button h-7 w-7" aria-label="Refresh fields and data" title="Refresh fields and data" disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onRefresh();
            setBusy(false);
          }}
        >
          <RefreshCw size={15} className={busy ? "animate-spin" : ""} aria-hidden />
        </button>
      </div>
      <div className="px-3 pb-2">
        <input type="search" className="input" placeholder="Find a field" aria-label="Find a field" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        <div className="flex items-center justify-between py-1 pl-2">
          <h3 className="heading">Measures</h3>
          <button type="button" className="icon-button h-7 w-7" aria-label="New measure" title="New measure" onClick={() => onMeasure()}>
            <Plus size={15} aria-hidden />
          </button>
        </div>
        <ul className="mb-3">
          {measures.filter((measure) => !wanted || matches(measure.name)).map((measure) => (
            <Field key={measure.id} item={{ kind: "measure", id: measure.id }} label={measure.name} Icon={Sigma} onAdd={onAdd}>
              <button type="button" className="icon-button h-7 w-7 opacity-0 group-hover/field:opacity-100 focus-visible:opacity-100" aria-label={`Edit ${measure.name}`} onClick={() => onMeasure(measure)}>
                <Pencil size={13} aria-hidden />
              </button>
            </Field>
          ))}
          {!measures.length && <li className="px-2 text-xs text-muted">Calculations you can reuse, such as a margin.</li>}
        </ul>
        {tables.map(({ table, columns }) => (
          <details key={`${table.key}${wanted ? "?" : ""}`} open={Boolean(wanted) || undefined} className="group/table">
            <summary className="flex list-none items-center gap-1.5 rounded-md px-1.5 py-1.5 text-sm font-medium hover:bg-hover [&::-webkit-details-marker]:hidden">
              <ChevronRight size={14} className="shrink-0 text-muted transition-transform group-open/table:rotate-90" aria-hidden />
              <span className="truncate" title={[table.description, table.key].filter(Boolean).join("\n")}>{table.label}</span>
            </summary>
            <ul className="mb-1 pl-3.5">
              {columns.map((column) => (
                <Field
                  key={column.name} item={{ kind: "column", table: table.key, column: column.name }} label={column.label}
                  about={[column.description, `In the database: ${column.name}`]} Icon={column.isKey ? KeyRound : TYPE_ICONS[column.type]} onAdd={onAdd}
                />
              ))}
              {!wanted && <Field item={{ kind: "rows", table: table.key }} label="Number of rows" Icon={Rows3} onAdd={onAdd} />}
            </ul>
          </details>
        ))}
        {!model.tables.length && <p className="px-2 py-4 text-sm text-muted">The database role can&apos;t read any tables. Grant it SELECT, then refresh.</p>}
        {model.tables.length > 0 && !offered.length && <p className="px-2 py-4 text-sm text-muted">An administrator has hidden all tables of this database.</p>}
        {wanted && !tables.length && <p className="px-2 py-4 text-sm text-muted">No field has this name.</p>}
      </div>
      <label className="flex items-center gap-2 border-t border-line px-4 py-2 text-xs text-muted">
        <input type="checkbox" className="accent-accent" checked={showKeys} onChange={(event) => setShowKeys(event.target.checked)} /> Show ID fields
      </label>
    </aside>
  );
}
