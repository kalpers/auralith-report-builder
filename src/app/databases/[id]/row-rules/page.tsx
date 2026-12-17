import { notFound } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { RowRules } from "@/components/row-rules";
import { loadModel } from "@/http/load-model";
import { pagePerson } from "@/http/session";
import { listPeople } from "@/modules/accounts/people";
import { isAdmin } from "@/modules/accounts/roles";
import { listRules } from "@/modules/sources/row-rules";

import { findDatabase } from "../find-database";

export const metadata = { title: "Row rules - Auralith" };

export default async function RowRulesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const person = await pagePerson(`/databases/${id}/row-rules`);
  if (!isAdmin(person)) notFound();
  const { sourceId, name } = await findDatabase(id);
  const [{ model, problem }, rules, people] = await Promise.all([loadModel(sourceId, "/databases/[id]/row-rules", true), listRules(sourceId), listPeople()]);
  return (
    <>
      <AppHeader person={person} here="databases" />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <RowRules
          dataSourceId={sourceId} database={name} model={model} problem={problem} rules={rules}
          people={people.filter((item) => !item.disabled).map((item) => ({ id: item.id, name: item.name, email: item.email }))}
        />
      </main>
    </>
  );
}
