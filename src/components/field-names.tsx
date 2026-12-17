"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { FieldName } from "@/modules/model/names";
import { humanize, type ModelColumn, type ModelTable } from "@/modules/model/types";
import { LONGEST_DESCRIPTION, LONGEST_LABEL, type FieldNamesInput } from "@/modules/sources/rules";

import { Problem, useRequest } from "./account-forms";
import { post } from "./designer/data";

type Draft = Omit<FieldName, "table" | "column">;

const keyOf = (table: string, column: string | null) => JSON.stringify([table, column]);
const savedOf = (item: ModelTable | ModelColumn): Draft => ({
  label: item.label === humanize(item.name) ? "" : item.label,
  description: item.description ?? "",
  hidden: item.hidden ?? false,
});
const alike = (a: Draft, b: Draft) => a.label === b.label && a.description === b.description && a.hidden === b.hidden;

function Row({ name, about, usual, value, onChange }: { name: string; about: string; usual: string; value: Draft; onChange: (value: Draft) => void }) {
  return (
    <li className="grid items-center gap-x-3 gap-y-2 px-4 py-3 sm:grid-cols-[11rem_12rem_1fr_auto]">
      <div className="min-w-0">
        <p className="text-sm font-medium break-all">{name}</p>
        <p className="text-xs text-muted">{about}</p>
      </div>
      <input
        className="input" aria-label={`Name for ${name}`} placeholder={usual} maxLength={LONGEST_LABEL}
        value={value.label} onChange={(event) => onChange({ ...value, label: event.target.value })}
      />
      <input
        className="input" aria-label={`Description of ${name}`} placeholder="Description" maxLength={LONGEST_DESCRIPTION}
        value={value.description} onChange={(event) => onChange({ ...value, description: event.target.value })}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox" className="h-4 w-4 accent-accent" aria-label={`Hide ${name}`}
          checked={value.hidden} onChange={(event) => onChange({ ...value, hidden: event.target.checked })}
        />
        Hide
      </label>
    </li>
  );
}

type Props = { dataSourceId: string | null; database: string; initialTables?: ModelTable[]; problem?: string };

export function FieldNames({ dataSourceId, database, initialTables = [], problem }: Props) {
  const { busy, error, run } = useRequest();
  const [tables, setTables] = useState(initialTables);
  const [chosen, setChosen] = useState(initialTables[0]?.key);
  /** Changes not saved yet, also those on tables that aren't shown now. */
  const [drafts, setDrafts] = useState<Record<string, FieldName>>({});
  const [note, setNote] = useState<string>();
  const table = tables.find((item) => item.key === chosen);
  const changes = Object.values(drafts);
  const unsaved = changes.length > 0;

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const rowFor = (of: ModelTable, column: ModelColumn | null) => {
    const item = column ?? of;
    const key = keyOf(of.key, column?.name ?? null);
    const saved = savedOf(item);
    return {
      usual: humanize(item.name),
      value: drafts[key] ?? saved,
      onChange: (value: Draft) => {
        setNote(undefined);
        setDrafts((now) => {
          const next = { ...now, [key]: { ...value, table: of.key, column: column?.name ?? null } };
          if (alike(value, saved)) delete next[key];
          return next;
        });
      },
    };
  };

  const save = () => run(async () => {
    const body: FieldNamesInput = { dataSourceId, fields: changes };
    const { tables: now } = await post<{ tables: ModelTable[] }>("/api/fields", body, "PUT");
    setTables(now);
    setDrafts({});
    setNote(`Saved ${changes.length} ${changes.length === 1 ? "change" : "changes"}. Reports show them when they are next opened.`);
  });

  return (
    <div className="space-y-4">
      <Link
        href="/databases" className="text-sm text-link hover:underline"
        onNavigate={(event) => { if (unsaved && !confirm("Leave without saving your changes?")) event.preventDefault(); }}
      >
        All databases
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Field names in {database}</h1>
      <p className="text-sm text-muted">
        Give tables and columns names that people understand. They count for every report on this database, and formulas keep using the names in the database.
        Builders see a description when they point at a field. Hidden fields are no longer offered, but reports that use them go on working.
        Hiding is for tidiness, not for secrets: to keep data from builders, take it away from the database user.
      </p>
      <Problem>{problem}</Problem>
      {!problem && !tables.length && <p className="text-sm text-muted">The database user can&apos;t read any tables.</p>}
      {table && (
        <form className="space-y-4" aria-label="Field names" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <fieldset disabled={busy} className="space-y-4">
            <label className="block text-sm">
              Table
              <select className="input mt-1" value={chosen} onChange={(event) => setChosen(event.target.value)}>
                {tables.map((item) => <option key={item.key} value={item.key}>{item.label} ({item.key}){item.hidden ? ", hidden" : ""}</option>)}
              </select>
            </label>
            <ul className="divide-y divide-line rounded-lg border border-line">
              <Row key={table.key} name={table.key} about="The table itself" {...rowFor(table, null)} />
              {table.columns.map((column) => (
                <Row key={`${table.key}.${column.name}`} name={column.name} about={column.isKey ? "ID" : column.type} {...rowFor(table, column)} />
              ))}
            </ul>
          </fieldset>
          <div className="sticky bottom-0 space-y-2 border-t border-line bg-canvas py-3">
            <Problem>{error}</Problem>
            {note && <p role="status" className="rounded-md bg-accent-soft px-3 py-2 text-sm">{note}</p>}
            <div className="flex items-center justify-end gap-2">
              {unsaved && <p className="mr-auto text-sm text-muted">{changes.length} unsaved {changes.length === 1 ? "change" : "changes"}</p>}
              <button type="button" className="button" disabled={!unsaved || busy} onClick={() => setDrafts({})}>Undo changes</button>
              <button className="button-primary" disabled={!unsaved || busy}>{busy ? "Saving" : "Save"}</button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
