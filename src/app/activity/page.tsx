import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";

import { AppHeader } from "@/components/app-header";
import { LocalTime } from "@/components/local-time";
import { pagePerson } from "@/http/session";
import { isAdmin } from "@/modules/accounts/roles";
import { AUDIT_KINDS, KIND_NAMES } from "@/modules/audit/kinds";
import { listActivity } from "@/modules/audit/log";

export const metadata = { title: "Activity - Auralith" };

/** Anything in the address that makes no sense is left out. */
const searchSchema = z.object({
  kind: z.enum(AUDIT_KINDS).optional().catch(undefined),
  text: z.string().trim().min(1).max(200).optional().catch(undefined),
  before: z.uuid().optional().catch(undefined),
});

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, unknown>> }) {
  const person = await pagePerson("/activity");
  if (!isAdmin(person)) notFound();
  const { kind, text, before } = searchSchema.parse(await searchParams);
  const { entries, more } = await listActivity({ kind, text, before });
  const filters = { ...(kind && { kind }), ...(text && { text }) };
  const searching = kind !== undefined || text !== undefined;
  return (
    <>
      <AppHeader person={person} here="activity" />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
        <p className="mb-4 text-sm text-muted">Who signed in, and who changed accounts, databases, row rules and sharing. It doesn&apos;t record who opens or edits reports.</p>
        {/* The key empties the fields when the search is cleared. */}
        <form key={`${kind} ${text}`} role="search" className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-sidebar p-4">
          <label className="min-w-52 flex-1 text-sm">Find a person or a word<input name="text" maxLength={200} defaultValue={text} className="input mt-1" /></label>
          <label className="w-40 text-sm">
            About
            <select name="kind" defaultValue={kind ?? ""} className="input mt-1">
              <option value="">Everything</option>
              {AUDIT_KINDS.map((item) => <option key={item} value={item}>{KIND_NAMES[item]}</option>)}
            </select>
          </label>
          <button className="button-primary">Show</button>
          {searching && <Link href="/activity" className="button">Clear</Link>}
        </form>
        {entries.length === 0 ? (
          <p className="rounded-lg border border-line px-4 py-8 text-center text-sm text-muted">{searching ? "Nothing matches this search." : "Nothing has been recorded yet."}</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {entries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <LocalTime at={entry.at.toISOString()} className="w-44 shrink-0 text-muted tabular-nums" />
                <div className="min-w-64 flex-1">
                  <p className="wrap-anywhere">{entry.summary}</p>
                  <p className="wrap-anywhere text-muted">{entry.actor}{entry.actorEmail && ` (${entry.actorEmail})`}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        <nav aria-label="Pages" className="mt-4 flex gap-2">
          {before && <Link href={{ pathname: "/activity", query: filters }} className="button">Newest</Link>}
          {more && <Link href={{ pathname: "/activity", query: { ...filters, before: entries.at(-1)!.id } }} className="button">Older</Link>}
        </nav>
      </main>
    </>
  );
}
