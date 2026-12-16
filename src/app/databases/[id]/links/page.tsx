import { notFound } from "next/navigation";
import { z } from "zod";

import { AppHeader } from "@/components/app-header";
import { TableLinks } from "@/components/table-links";
import { HttpError } from "@/http/errors";
import { loadModel } from "@/http/load-model";
import { pagePerson } from "@/http/session";
import { isAdmin } from "@/modules/accounts/roles";
import { listLinks } from "@/modules/sources/links";
import { BUILT_IN } from "@/modules/sources/rules";
import { builtInName, findSource } from "@/modules/sources/sources";

export const metadata = { title: "Table links - Auralith" };

async function nameOf(id: string) {
  if (id === BUILT_IN) return builtInName();
  if (!z.uuid().safeParse(id).success) notFound();
  try {
    return (await findSource(id)).name;
  } catch (error) {
    if (error instanceof HttpError) notFound();
    throw error;
  }
}

export default async function LinksPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const person = await pagePerson(`/databases/${id}/links`);
  if (!isAdmin(person)) notFound();
  const name = await nameOf(id);
  const sourceId = id === BUILT_IN ? null : id;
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
