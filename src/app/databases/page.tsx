import { notFound } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { DatabaseList } from "@/components/database-list";
import { pagePerson } from "@/http/session";
import { isAdmin } from "@/modules/accounts/roles";
import { builtInName, listSources } from "@/modules/sources/sources";

export const metadata = { title: "Databases - Auralith" };

export default async function DatabasesPage() {
  const person = await pagePerson("/databases");
  if (!isAdmin(person)) notFound();
  return (
    <>
      <AppHeader person={person} here="databases" />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <DatabaseList databases={await listSources()} builtIn={builtInName()} />
      </main>
    </>
  );
}
