import { notFound } from "next/navigation";

import { AppHeader } from "@/components/app-header";
import { PeopleList } from "@/components/people-list";
import { pagePerson } from "@/http/session";
import { listPeople } from "@/modules/accounts/people";
import { isAdmin } from "@/modules/accounts/roles";

export const metadata = { title: "People - Auralith" };

export default async function PeoplePage() {
  const person = await pagePerson("/people");
  if (!isAdmin(person)) notFound();
  return (
    <>
      <AppHeader person={person} here="people" />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <h1 className="mb-4 text-2xl font-semibold tracking-tight">People</h1>
        <PeopleList people={await listPeople()} selfId={person.id} />
      </main>
    </>
  );
}
