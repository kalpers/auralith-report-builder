import type { Metadata } from "next";

import { WelcomeForm } from "@/components/account-forms";
import { WelcomeFrame } from "@/components/app-header";
import { currentPerson } from "@/http/session";
import { personForLink } from "@/modules/accounts/sign-in";

export const metadata: Metadata = { title: "Choose a password - Auralith", referrer: "no-referrer" };

export default async function WelcomePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Like every page, this first checks that report storage is ready for this version of the app.
  await currentPerson();
  const person = await personForLink(token);
  if (!person) {
    return <WelcomeFrame title="This link doesn't work"><p className="text-sm text-muted">It was used or has run out. Ask an administrator for a new one.</p></WelcomeFrame>;
  }
  return <WelcomeFrame title={`Welcome, ${person.name}`}><WelcomeForm link={token} email={person.email} /></WelcomeFrame>;
}
