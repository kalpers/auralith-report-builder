import Link from "next/link";

import { isAdmin } from "@/modules/accounts/roles";
import type { Person } from "@/modules/accounts/sign-in";

import { SignOutButton } from "./account-forms";
import { LogoGlyph } from "./logo";

export function AppHeader({ person, here }: { person: Person; here: "reports" | "databases" | "people" | "activity" | "account" }) {
  const item = (href: string, name: string, key: typeof here) => (
    <Link href={href} aria-current={here === key ? "page" : undefined} className={`rounded-md px-3 py-1.5 text-sm ${here === key ? "bg-accent-soft font-medium" : "text-muted hover:bg-hover"}`}>
      {name}
    </Link>
  );
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-1 px-6 py-3">
        <p className="mr-auto flex items-center gap-2.5 font-semibold tracking-tight"><LogoGlyph /> Auralith Report Builder</p>
        <nav aria-label="Main" className="flex flex-wrap gap-1">
          {item("/", "Reports", "reports")}
          {isAdmin(person) && item("/databases", "Databases", "databases")}
          {isAdmin(person) && item("/people", "People", "people")}
          {isAdmin(person) && item("/activity", "Activity", "activity")}
          {item("/account", person.name, "account")}
        </nav>
        <SignOutButton />
      </div>
    </header>
  );
}

/** The frame of the pages people see before they are signed in. */
export function WelcomeFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-sidebar p-6">
      <div className="w-full max-w-sm rounded-xl border border-line bg-raised p-7">
        <p className="mb-6 flex items-center gap-2.5 text-sm font-semibold"><LogoGlyph /> Auralith Report Builder</p>
        <h1 className="mb-4 text-xl font-semibold tracking-tight">{title}</h1>
        {children}
      </div>
    </main>
  );
}
