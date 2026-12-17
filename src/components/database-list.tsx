"use client";

import { Link2, ListFilter, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { BUILT_IN, ENGINE_NAMES, USUAL_KEEP_MINUTES, type Engine, type TlsMode } from "@/modules/sources/rules";
import type { ListedSource } from "@/modules/sources/sources";

import { Problem, useRequest } from "./account-forms";
import { post } from "./designer/data";

const TLS_NAMES: Record<TlsMode, string> = {
  off: "Off (this computer or a network you trust)",
  encrypt: "On",
  verify: "On, and check the server's certificate",
};

const USUAL: Record<Engine, { port: number; tls: TlsMode }> = {
  postgres: { port: 5432, tls: "off" },
  // It can always encrypt, and the network would show the password otherwise.
  sqlserver: { port: 1433, tls: "encrypt" },
  snowflake: { port: 443, tls: "verify" },
};

const KEEP_CHOICES = [0, 1, 5, 15, 60];
const keepName = (minutes: number) => (minutes === 0 ? "Don't keep them" : minutes === 60 ? "1 hour" : `${minutes} ${minutes === 1 ? "minute" : "minutes"}`);

const PageButtons = ({ id, name }: { id: string; name: string }) => (
  <>
    <Link href={`/databases/${id}/links`} className="button" aria-label={`Table links in ${name}`}><Link2 size={15} aria-hidden /> Table links</Link>
    <Link href={`/databases/${id}/fields`} className="button" aria-label={`Field names in ${name}`}><Tag size={15} aria-hidden /> Field names</Link>
    <Link href={`/databases/${id}/row-rules`} className="button" aria-label={`Row rules in ${name}`}><ListFilter size={15} aria-hidden /> Row rules</Link>
  </>
);

type Checked = { tables?: number; warning?: string };

function DatabaseForm({ database, onDone, onCancel }: { database?: ListedSource; onDone: (note: string) => void; onCancel: () => void }) {
  const { busy, error, run } = useRequest();
  const [engine, setEngine] = useState<Engine>(database?.engine ?? "postgres");
  const snowflake = engine === "snowflake";
  const keep = database?.keepMinutes ?? USUAL_KEEP_MINUTES;
  const usual = database?.engine === engine ? database : USUAL[engine];
  return (
    <form
      aria-label={database ? `Edit ${database.name}` : "Add a database"}
      className="grid gap-3 rounded-lg border border-line bg-sidebar p-4 sm:grid-cols-6"
      onSubmit={(event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(event.currentTarget));
        void run(async () => {
          const path = database ? `/api/data-sources/${database.id}` : "/api/data-sources";
          const { tables, warning } = await post<Checked>(path, values, database ? "PUT" : "POST");
          onDone([`Saved "${String(values.name)}".`, tables && `It works: ${tables} ${tables === 1 ? "table" : "tables"} can be read.`, warning].filter(Boolean).join(" "));
        });
      }}
    >
      <label className="text-sm sm:col-span-4">Name<input name="name" required maxLength={80} defaultValue={database?.name} autoFocus className="input mt-1" /></label>
      <label className="text-sm sm:col-span-2">
        Kind
        <select name="engine" value={engine} onChange={(event) => setEngine(event.target.value as Engine)} className="input mt-1">
          {(Object.keys(ENGINE_NAMES) as Engine[]).map((kind) => <option key={kind} value={kind}>{ENGINE_NAMES[kind]}{kind === "snowflake" && " (untested)"}</option>)}
        </select>
      </label>
      {snowflake && (
        <p className="rounded-md bg-accent-soft px-3 py-2 text-sm sm:col-span-6">
          Snowflake support hasn&apos;t been tried on a real account yet. Compare its numbers with your own before you rely on them.
        </p>
      )}
      <label className={`text-sm ${snowflake ? "sm:col-span-6" : "sm:col-span-4"}`}>Server<input name="host" required maxLength={253} defaultValue={database?.host} placeholder={snowflake ? "myorg-myaccount.snowflakecomputing.com" : "db.example.com"} spellCheck={false} className="input mt-1" /></label>
      <label className="text-sm sm:col-span-2" hidden={snowflake}>Port<input key={engine} name="port" type="number" min={1} max={65_535} required defaultValue={usual.port} className="input mt-1" /></label>
      <label className="text-sm sm:col-span-2">Database<input name="database" required maxLength={128} defaultValue={database?.database} spellCheck={false} className="input mt-1" /></label>
      <label className="text-sm sm:col-span-2">User<input name="username" required maxLength={128} defaultValue={database?.username} autoComplete="off" spellCheck={false} className="input mt-1" /></label>
      {snowflake ? (
        <>
          <label className="text-sm sm:col-span-2">Warehouse<input name="warehouse" required maxLength={255} defaultValue={database?.warehouse ?? ""} spellCheck={false} className="input mt-1" /></label>
          <label className="text-sm sm:col-span-6">Role<input name="role" maxLength={255} defaultValue={database?.role ?? ""} placeholder="The user's own" spellCheck={false} className="input mt-1" /></label>
          <label className="text-sm sm:col-span-6">
            Private key
            <textarea
              name="password" required={!database} maxLength={10_000} rows={4} autoComplete="off" spellCheck={false} className="input mt-1 h-auto font-mono text-xs"
              placeholder={database ? "Leave empty to keep it" : "-----BEGIN PRIVATE KEY-----"}
            />
          </label>
        </>
      ) : (
        <label className="text-sm sm:col-span-2">
          Password
          <input name="password" type="password" required={!database} maxLength={1000} autoComplete="new-password" placeholder={database && "Leave empty to keep it"} className="input mt-1" />
        </label>
      )}
      <label className="text-sm sm:col-span-6" hidden={snowflake}>
        Encrypted connection
        <select key={engine} name="tls" defaultValue={usual.tls} className="input mt-1">
          {(Object.keys(TLS_NAMES) as TlsMode[]).map((mode) => <option key={mode} value={mode}>{TLS_NAMES[mode]}</option>)}
        </select>
      </label>
      <div className="text-sm sm:col-span-6">
        <label>
          Keep answers for
          <select name="keepMinutes" defaultValue={keep} aria-describedby="keep-help" className="input mt-1">
            {[...new Set([...KEEP_CHOICES, keep])].sort((a, b) => a - b).map((minutes) => <option key={minutes} value={minutes}>{keepName(minutes)}</option>)}
          </select>
        </label>
        <p id="keep-help" className="mt-1 text-muted">Reports open faster and ask the database less often, but can show numbers that are this old. Each report says when its numbers were read.</p>
      </div>
      <div className="space-y-3 sm:col-span-6">
        <Problem>{error}</Problem>
        <div className="flex justify-end gap-2">
          <button type="button" className="button" onClick={onCancel}>Cancel</button>
          <button className="button-primary" disabled={busy}>{busy ? "Trying the connection" : "Save"}</button>
        </div>
      </div>
    </form>
  );
}

export function DatabaseList({ databases, builtIn }: { databases: ListedSource[]; builtIn?: string }) {
  const router = useRouter();
  const { busy, error, run } = useRequest();
  const [editing, setEditing] = useState<string>();
  const [note, setNote] = useState<string>();

  const open = (id?: string) => {
    setEditing(id);
    setNote(undefined);
  };
  const done = (text: string) => {
    setEditing(undefined);
    setNote(text);
    router.refresh();
  };
  const remove = (database: ListedSource) => {
    if (!confirm(`Remove "${database.name}" from this app, with its table links, field names and row rules? The database itself stays as it is.`)) return;
    void run(async () => {
      await post(`/api/data-sources/${database.id}`, undefined, "DELETE");
      done(`Removed "${database.name}".`);
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Databases</h1>
        <button type="button" className="button-primary" onClick={() => open("new")}><Plus size={16} aria-hidden /> Add a database</button>
      </div>
      {editing === "new" && <DatabaseForm onDone={done} onCancel={() => open()} />}
      <Problem>{error}</Problem>
      {note && <p role="status" className="rounded-md bg-accent-soft px-3 py-2 text-sm">{note}</p>}
      <ul className="divide-y divide-line rounded-lg border border-line">
        {builtIn !== undefined && (
          <li className="flex flex-wrap items-center gap-2 px-4 py-3">
            <div className="min-w-48 flex-1">
              <p className="font-medium">{builtIn}</p>
              <p className="text-sm text-muted">Set in .env</p>
            </div>
            <PageButtons id={BUILT_IN} name={builtIn} />
          </li>
        )}
        {builtIn === undefined && !databases.length && <li className="px-4 py-8 text-center text-muted">No databases yet. Add the one you want to report on.</li>}
        {databases.map((database) =>
          editing === database.id ? (
            <li key={database.id} className="p-3"><DatabaseForm database={database} onDone={done} onCancel={() => open()} /></li>
          ) : (
            <li key={database.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <div className="min-w-48 flex-1">
                <p className="font-medium">{database.name}</p>
                <p className="text-sm break-all text-muted">
                  {ENGINE_NAMES[database.engine]}: {database.username} at {database.host}:{database.port}/{database.database}, used by {database.reports} {database.reports === 1 ? "report" : "reports"}
                </p>
              </div>
              <PageButtons id={database.id} name={database.name} />
              <button type="button" className="button" onClick={() => open(database.id)}><Pencil size={15} aria-hidden /> Edit</button>
              <button
                type="button" className="icon-button" aria-label={`Remove ${database.name}`} disabled={busy || database.reports > 0}
                title={database.reports > 0 ? "Reports still use this database" : "Remove"} onClick={() => remove(database)}
              >
                <Trash2 size={16} aria-hidden />
              </button>
            </li>
          ),
        )}
      </ul>
      <p className="text-sm text-muted">
        Every builder can report on all of these, within their row rules. Use a database user that can only read, and only what builders may see.
        A report always keeps the database it was made with.
      </p>
    </div>
  );
}
