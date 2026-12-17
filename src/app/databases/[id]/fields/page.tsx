import { notFound } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { FieldNames } from "@/components/field-names";
import { loadModel } from "@/http/load-model";
import { pagePerson } from "@/http/session";
import { isAdmin } from "@/modules/accounts/roles";

import { findDatabase } from "../find-database";

export const metadata = { title: "Field names - Auralith" };

export default async function FieldsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const person = await pagePerson(`/databases/${id}/fields`);
  if (!isAdmin(person)) notFound();
  const { sourceId, name } = await findDatabase(id);
  const { model, problem } = await loadModel(sourceId, "/databases/[id]/fields", true);
  return (
    <>
      <AppHeader person={person} here="databases" />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <FieldNames dataSourceId={sourceId} database={name} initialTables={model?.tables} problem={problem} />
      </main>
    </>
  );
}
