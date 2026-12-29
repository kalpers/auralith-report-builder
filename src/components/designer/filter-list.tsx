"use client";

import { useDndContext, useDroppable } from "@dnd-kit/core";
import { Plus, X } from "lucide-react";

import type { Model } from "@/modules/model/types";
import { addFilter, dimensionLabel, isActive, isGroup, toDimension } from "@/modules/reports/build";
import { MOST_FILTERS, type AnyOf, type Condition, type Filter, type Source } from "@/modules/reports/definition";

import { FieldPicker } from "./field-picker";
import { FilterChoice, newFilter } from "./filter-choice";
import { describeFilter } from "./format";

type AddProps = { on: string; filters: Condition[]; model: Model; onChange: (filters: Condition[]) => void };

export function AddFilter({ on, filters, model, onChange }: AddProps) {
  return (
    <FieldPicker
      label={`Add a filter on this ${on}`} model={model} disabled={filters.length >= MOST_FILTERS}
      onPick={(item) => {
        const field = toDimension(model, item);
        if (field) onChange(addFilter(filters, newFilter(model, field)));
      }}
    />
  );
}

function FilterCard({ filter, model, source, open, inGroup, onChange, onRemove }: {
  filter: Filter; model: Model; source: Source; open: boolean; inGroup?: boolean; onChange: (filter: Filter) => void; onRemove: () => void;
}) {
  const label = dimensionLabel(model, filter.field);
  return (
    <details open={open || undefined} className="rounded-md border border-line bg-raised">
      <summary className="flex items-center gap-1 py-0.5 pr-0.5 pl-2 text-sm">
        <span className="min-w-0 flex-1">
          <span className="block truncate">{label}</span>
          <span className="block truncate text-xs text-muted">{inGroup && !isActive(filter) ? "Not used until you choose" : describeFilter(model, filter)}</span>
        </span>
        <button type="button" className="icon-button h-6 w-6" aria-label={`Remove the ${label} filter`} onClick={onRemove}>
          <X size={13} aria-hidden />
        </button>
      </summary>
      <div className="flex max-h-56 flex-col border-t border-line p-2">
        <FilterChoice source={source} model={model} filter={filter} onChange={onChange} />
      </div>
    </details>
  );
}

/** A box to drop fields in. `group` is the place of a group in its list. */
function useFilterDrop(scope: "visual" | "page", group?: number) {
  const { setNodeRef, isOver } = useDroppable({ id: `filters:${scope}${group === undefined ? "" : `:${group}`}`, data: { to: "filters", scope, group } });
  const { active } = useDndContext();
  const dragging = active?.data.current?.kind === "field" && active.data.current.item.kind === "column";
  return { ref: setNodeRef, look: `min-h-9 space-y-1.5 rounded-md border border-dashed p-1 ${isOver ? "border-accent bg-accent-soft" : dragging ? "border-accent" : "border-control/50"}` };
}

const cardKey = (filter: Filter, i: number) => `${i}:${filter.field.table}.${filter.field.column}`;

type GroupProps = { to: "visual" | "page"; at: number; group: AnyOf; model: Model; source: Source; onChange: (group: AnyOf, member?: number) => void; onRemove: () => void };

function Group({ to, at, group: { any }, model, source, onChange, onRemove }: GroupProps) {
  const { ref, look } = useFilterDrop(to, at);
  return (
    <div role="group" aria-label="Any of these" className="rounded-md border border-line bg-raised p-1">
      <div className="mb-1 flex items-center gap-1 pl-1 text-sm">
        <span className="min-w-0 flex-1 truncate">Any of these</span>
        <FieldPicker
          label="Add a filter to this group" model={model} disabled={any.length >= MOST_FILTERS}
          onPick={(item) => {
            const field = toDimension(model, item);
            if (field) onChange({ any: [...any, newFilter(model, field)] });
          }}
        />
        <button type="button" className="icon-button h-6 w-6" aria-label="Remove this group" onClick={onRemove}>
          <X size={13} aria-hidden />
        </button>
      </div>
      <div ref={ref} className={look}>
        {any.map((filter, i) => (
          <div key={cardKey(filter, i)}>
            {i > 0 && <p className="pb-1.5 text-center text-xs text-muted">or</p>}
            <FilterCard
              inGroup filter={filter} model={model} source={source} open={any.length === 1}
              onChange={(next) => onChange({ any: any.map((item, place) => (place === i ? next : item)) }, i)}
              onRemove={() => onChange({ any: any.filter((_, place) => place !== i) })}
            />
          </div>
        ))}
        {any.length < 2 && <p className="px-1.5 py-1 text-xs text-muted">{any.length ? "Add another field. One match is enough." : "Drop or add fields. One match is enough."}</p>}
      </div>
    </div>
  );
}

type FiltersProps = { to: "visual" | "page"; filters: Condition[]; model: Model; source: Source; onChange: (filters: Condition[], key?: string) => void };

/** Everything in the list has to hold. In a group, one match is enough. */
export function Filters({ to, filters, model, source, onChange }: FiltersProps) {
  const { ref, look } = useFilterDrop(to);
  const set = (at: number, next: Condition, key?: string) => onChange(filters.map((item, i) => (i === at ? next : item)), key);
  const remove = (at: number) => onChange(filters.filter((_, i) => i !== at));
  return (
    <>
      <div ref={ref} className={look}>
        {filters.map((item, i) =>
          isGroup(item) ? (
            <Group
              key={`${i}:group`} to={to} at={i} group={item} model={model} source={source}
              onChange={(next, member) => set(i, next, member === undefined ? undefined : `filter:${to}:${i}:${member}`)} onRemove={() => remove(i)}
            />
          ) : (
            <FilterCard
              key={cardKey(item, i)} filter={item} model={model} source={source} open={filters.length === 1}
              onChange={(next) => set(i, next, `filter:${to}:${i}`)} onRemove={() => remove(i)}
            />
          ),
        )}
        {!filters.length && <p className="px-1.5 py-1 text-xs text-muted">Drop or add a field to filter by it</p>}
      </div>
      <button
        type="button" disabled={filters.length >= MOST_FILTERS} aria-label={`Add "any of these" to this ${to}`} title="A group of filters where one match is enough"
        className="mt-1.5 flex items-center gap-1 rounded px-1 py-0.5 text-xs text-muted hover:bg-hover hover:text-fg disabled:opacity-50" onClick={() => onChange([...filters, { any: [] }])}
      >
        <Plus size={12} aria-hidden /> Any of these
      </button>
    </>
  );
}
