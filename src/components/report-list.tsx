"use client";

import { CopyPlus, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { Access } from "@/modules/accounts/roles";

import { post } from "./designer/data";

type Item = { id: string; name: string; updatedAt: string; pages: number; visuals: number; access: Access; owner?: string; dataSource?: string };
type Database = { id: string | null; name: string };

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? "" : "s"}`;

type Props = { reports: Item[]; databases: Database[]; builder: boolean; admin: boolean };

/** Only builders get a list of databases. It is empty until an administrator adds one, unless .env has one. */
export function ReportList({ reports, databases, builder, admin }: Props) {
  const canCreate = databases.length > 0;
  const many = databases.length > 1;
  const [databaseId, setDatabaseId] = useState(databases[0]?.id ?? "");
  const builtIn = databases.find((database) => database.id === null)?.name ?? "a database no longer in .env";
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (problem) {
      setError((problem as Error).message);
    }
    setBusy(false);
  };
  const create = () =>
    run(async () => {
      const { id } = await post<{ id: string }>("/api/reports", { name: "Untitled report", dataSourceId: databaseId || null });
      router.push(`/reports/${id}`);
    });
  const copy = (report: Item) =>
    run(async () => {
      const { id } = await post<{ id: string }>(`/api/reports/${report.id}/copy`);
      router.push(`/reports/${id}`);
    });
  const remove = (report: Item) => {
    if (!confirm(`Delete "${report.name}"? This can't be undone.`)) return;
    void run(async () => {
      await post(`/api/reports/${report.id}`, undefined, "DELETE");
      router.refresh();
    });
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-semibold tracking-tight">Reports</h1>
        {many && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted">Data from</span>
            <select className="input w-52" value={databaseId} onChange={(event) => setDatabaseId(event.target.value)}>
              {databases.map(({ id, name }) => <option key={id ?? ""} value={id ?? ""}>{name}</option>)}
            </select>
          </label>
        )}
        {canCreate && (
          <button type="button" className="button-primary" onClick={create} disabled={busy}>
            <Plus size={16} aria-hidden /> New report
          </button>
        )}
      </div>
      {error && <p role="alert" className="mb-4 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      {builder && !canCreate && (
        <p className="mb-4 rounded-md bg-accent-soft px-3 py-2 text-sm">
          There is no database to report on yet. {admin ? <>Add one on the <Link href="/databases" className="underline">Databases page</Link>.</> : "An administrator can add one."}
        </p>
      )}
      {reports.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-6 py-16 text-center text-muted">
          {builder ? "No reports yet. Make one and drag your data onto the page." : "No reports have been shared with you yet."}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {reports.map((report) => (
            <li key={report.id} className="flex items-center gap-2 pr-3 hover:bg-hover/50">
              <Link href={`/reports/${report.id}`} className="min-w-0 flex-1 px-4 py-3.5">
                <span className="block truncate font-medium">{report.name}</span>
                <span className="text-sm text-muted" suppressHydrationWarning>
                  {count(report.pages, "page")}, {count(report.visuals, "visual")}. Changed{" "}
                  {new Date(report.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                  {many && `. Data from ${report.dataSource ?? builtIn}`}
                  {report.owner && `. Shared by ${report.owner}`}
                </span>
              </Link>
              {builder && (
                <button type="button" className="icon-button" aria-label={`Copy ${report.name}`} title="Make a copy" onClick={() => copy(report)} disabled={busy}>
                  <CopyPlus size={16} aria-hidden />
                </button>
              )}
              {report.access === "owner" && (
                <button type="button" className="icon-button" aria-label={`Delete ${report.name}`} onClick={() => remove(report)} disabled={busy}>
                  <Trash2 size={16} aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
