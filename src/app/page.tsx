import { AppHeader } from "@/components/app-header";
import { ReportList } from "@/components/report-list";
import { pagePerson } from "@/http/session";
import { canBuild, isAdmin } from "@/modules/accounts/roles";
import { listReports } from "@/modules/reports/store";
import { sourceChoices } from "@/modules/sources/sources";

export default async function HomePage() {
  const person = await pagePerson("/");
  const builder = canBuild(person);
  return (
    <>
      <AppHeader person={person} here="reports" />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <ReportList reports={await listReports(person)} databases={builder ? await sourceChoices() : []} builder={builder} admin={isAdmin(person)} />
      </main>
    </>
  );
}
