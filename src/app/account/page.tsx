import { PasswordForm } from "@/components/account-forms";
import { AppHeader } from "@/components/app-header";
import { pagePerson } from "@/http/session";

export const metadata = { title: "Your account - Auralith" };

export default async function AccountPage() {
  const person = await pagePerson("/account");
  return (
    <>
      <AppHeader person={person} here="account" />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">{person.name}</h1>
        <p className="mb-8 text-muted">{person.email}</p>
        <h2 className="mb-3 font-semibold">Change your password</h2>
        <PasswordForm email={person.email} />
      </main>
    </>
  );
}
