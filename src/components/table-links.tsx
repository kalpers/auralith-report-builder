"use client";

import { ArrowRight, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { TableLink } from "@/modules/model/links";
import { findColumn, findTable, type Model } from "@/modules/model/types";
import type { TableLinkInput } from "@/modules/sources/rules";

import { Problem, useRequest } from "./account-forms";
import { post } from "./designer/data";

const MOST_PAIRS = 4;
const NO_PAIR: [string, string] = ["", ""];

function Choice({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <label className="min-w-0 text-sm">
      {label}
      <select required value={value} onChange={(event) => onChange(event.target.value)} className="input mt-1">
        <option value="">Choose</option>
        {options.map((option) => <option key={option}>{option}</option>)}
      </select>
    </label>
  );
}

type FormProps = { dataSourceId: string | null; model: Model; onDone: (note: string) => void; onCancel: () => void };

function LinkForm({ dataSourceId, model, onDone, onCancel }: FormProps) {
  const { busy, error, run } = useRequest();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [columns, setColumns] = useState([NO_PAIR]);
  const [ignoreEmpty, setIgnoreEmpty] = useState(false);
  const tables = model.tables.map((table) => table.key);
  const columnsOf = (table: string) => findTable(model, table)?.columns.map((column) => column.name) ?? [];
  /** Only text can be empty. */
  const hasText = columns.some(([, theirs]) => findColumn(model, to, theirs)?.type === "text");
  const change = (at: number, pair: [string, string]) => setColumns(columns.map((item, i) => (i === at ? pair : item)));

  return (
    <form
      aria-label="Link two tables" className="space-y-3 rounded-lg border border-line bg-sidebar p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const body: TableLinkInput = { dataSourceId, from, to, columns, ignoreEmpty: ignoreEmpty && hasText };
        void run(async () => {
          const { total, matched } = await post<{ total?: number; matched?: number }>("/api/links", body);
          const found = total === undefined || matched === undefined
            ? "Counting the matches took too long."
            : `${matched.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} rows in ${from} have a match.${matched < total ? " The others show as blank." : ""}`;
          onDone(`Linked ${from} to ${to}. ${found}`);
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice
          label="Many rows of" value={from} options={tables}
          onChange={(table) => { setFrom(table); setColumns(columns.map(([, theirs]) => ["", theirs])); }}
        />
        <Choice
          label="match one row of" value={to} options={tables}
          onChange={(table) => { setTo(table); setColumns(columns.map(([ours]) => [ours, ""])); }}
        />
        {columns.map(([ours, theirs], at) => (
          <div key={at} className="contents">
            <Choice label={at ? `and where column ${at + 1}` : "where the column"} value={ours} options={columnsOf(from)} onChange={(name) => change(at, [name, theirs])} />
            <Choice label={at ? `equals column ${at + 1}` : "equals the column"} value={theirs} options={columnsOf(to)} onChange={(name) => change(at, [ours, name])} />
          </div>
        ))}
      </div>
      {hasText && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-accent" checked={ignoreEmpty} onChange={(event) => setIgnoreEmpty(event.target.checked)} />
          <span>Ignore empty text <span className="block text-muted">Rows where a matched column is empty, or only spaces, never find a match. They stay in the totals, under blank.</span></span>
        </label>
      )}
      <Problem>{error}</Problem>
      <div className="flex flex-wrap justify-end gap-2">
        <div className="mr-auto flex flex-wrap gap-2">
          {columns.length < MOST_PAIRS && (
            <button type="button" className="button" onClick={() => setColumns([...columns, NO_PAIR])}><Plus size={15} aria-hidden /> Match another column</button>
          )}
          {columns.length > 1 && <button type="button" className="button" onClick={() => setColumns(columns.slice(0, -1))}>Remove the last pair</button>}
        </div>
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
        <button className="button-primary" disabled={busy}>{busy ? "Checking the data" : "Link"}</button>
      </div>
    </form>
  );
}

function Joined({ from, to, columns, ignoreEmpty }: Pick<TableLink, "from" | "to" | "columns"> & { ignoreEmpty?: boolean }) {
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-2 font-medium break-all">
        {from} <ArrowRight size={15} className="shrink-0 text-muted" aria-label="to" /> {to}
      </p>
      <p className="text-sm break-all text-muted">{columns.map(([ours, theirs]) => `${ours} = ${theirs}`).join(" and ")}{ignoreEmpty && ", ignoring empty text"}</p>
    </>
  );
}

/** Whether a link is used, and how it is kept from counting twice. */
function State({ link, model }: { link: TableLink; model: Model }) {
  const used = model.relationships.find((edge) => edge.link?.id === link.id);
  if (!used) return <p className="text-sm text-warning">Not used now: a table or column is gone, can&apos;t be read or has another type.</p>;
  return (
    <p className="text-sm text-muted">
      {used.link!.unique
        ? `The database makes sure that these values never repeat in ${link.to}.`
        : `Each query checks that these values don't repeat in ${link.to}. A unique index there makes that unnecessary, if the database enforces it.`}
    </p>
  );
}

type Props = { dataSourceId: string | null; database: string; model?: Model; problem?: string; links: TableLink[] };

export function TableLinks({ dataSourceId, database, model, problem, links }: Props) {
  const router = useRouter();
  const { busy, error, run } = useRequest();
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string>();
  const keys = model?.relationships.filter((edge) => !edge.link) ?? [];

  const done = (text: string) => {
    setAdding(false);
    setNote(text);
    router.refresh();
  };
  const remove = (link: TableLink) => {
    const question = `Remove the link from ${link.from} to ${link.to}? Visuals that combine these tables will show a message instead, and filters that need the link will no longer apply.`;
    if (!confirm(question)) return;
    void run(async () => {
      await post(`/api/links/${link.id}`, undefined, "DELETE");
      done(`Removed the link from ${link.from} to ${link.to}.`);
    });
  };

  return (
    <div className="space-y-4">
      <Link href="/databases" className="text-sm text-link hover:underline">All databases</Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Table links in {database}</h1>
        {model && (
          <button type="button" className="button-primary" onClick={() => { setAdding(true); setNote(undefined); }}><Plus size={16} aria-hidden /> Link two tables</button>
        )}
      </div>
      <p className="text-sm text-muted">
        Linked tables can be combined in one visual. Foreign keys already count as links, so only add what the database doesn&apos;t say.
        A new link counts at once for every report on this database, and filters can reach more visuals through it.
      </p>
      <Problem>{problem}</Problem>
      {adding && model && <LinkForm dataSourceId={dataSourceId} model={model} onDone={done} onCancel={() => setAdding(false)} />}
      <Problem>{error}</Problem>
      {note && <p role="status" className="rounded-md bg-accent-soft px-3 py-2 text-sm">{note}</p>}
      <section aria-labelledby="added" className="space-y-2">
        <h2 id="added" className="heading">Added here</h2>
        {links.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {links.map((link) => (
              <li key={link.id} className="flex items-center gap-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <Joined {...link} />
                  {model && <State link={link} model={model} />}
                </div>
                <button type="button" className="icon-button" aria-label={`Remove the link from ${link.from} to ${link.to}`} title="Remove" disabled={busy} onClick={() => remove(link)}>
                  <Trash2 size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">No links yet.</p>}
      </section>
      {model && (
        <section aria-labelledby="keys" className="space-y-2">
          <h2 id="keys" className="heading">From foreign keys</h2>
          {keys.length ? (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {keys.map((edge, at) => <li key={at} className="px-4 py-3"><Joined {...edge} /></li>)}
            </ul>
          ) : <p className="text-sm text-muted">This database has none that can be read.</p>}
        </section>
      )}
    </div>
  );
}
