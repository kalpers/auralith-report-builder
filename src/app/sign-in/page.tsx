import { redirect } from "next/navigation";

import { SignInForm } from "@/components/account-forms";
import { WelcomeFrame } from "@/components/app-header";
import { currentPerson } from "@/http/session";
import { safeNext } from "@/modules/accounts/rules";

export const metadata = { title: "Sign in - Auralith" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNext((await searchParams).next);
  if (await currentPerson()) redirect(next);
  return <WelcomeFrame title="Sign in"><SignInForm next={next} /></WelcomeFrame>;
}
