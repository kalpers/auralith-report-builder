import { notFound } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { TableLinks } from "@/components/table-links";
import { loadModel } from "@/http/load-model";
import { pagePerson } from "@/http/session";
import { isAdmin } from "@/modules/accounts/roles";
import { listLinks } from "@/modules/sources/links";

import { findDatabase } from "../find-database";

export const metadata = { title: "Table links - Auralith" };

export default async function LinksPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const person = await pagePerson(`/databases/${id}/links`);
  if (!isAdmin(person)) notFound();
  const { sourceId, name } = await findDatabase(id);
  const [{ model, problem }, links] = await Promise.all([loadModel(sourceId, "/databases/[id]/links", true), listLinks(sourceId)]);
  return (
    <>
      <AppHeader person={person} here="databases" />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <TableLinks dataSourceId={sourceId} database={name} model={model} problem={problem} links={links} />
      </main>
    </>
  );
}
