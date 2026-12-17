import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { env } from "@/config/env";
import { requireStorage } from "@/db/storage-version";
import { canBuild, isAdmin } from "@/modules/accounts/roles";
import { personForSession, SESSION_DAYS, type Person } from "@/modules/accounts/sign-in";

import { HttpError } from "./errors";

const secure = () => env().APP_BASE_URL.startsWith("https:");
/** Over HTTPS, browsers refuse a "__Host-" cookie set by any other site, including subdomains. */
const cookieName = () => (secure() ? "__Host-auralith-reports" : "auralith-reports");

export const sessionSecret = async () => (await cookies()).get(cookieName())?.value;

export async function setSession(secret: string) {
  (await cookies()).set(cookieName(), secret, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: SESSION_DAYS * 86_400 });
}

export const clearSession = async () => {
  (await cookies()).set(cookieName(), "", { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: 0 });
};

/** Read once for each request, however many parts of a page ask. */
export const currentPerson = cache(async (): Promise<Person | undefined> => {
  const secret = await sessionSecret();
  await requireStorage();
  return secret ? personForSession(secret) : undefined;
});

/** For pages: goes to the sign-in page when nobody is signed in. */
export async function pagePerson(path: string): Promise<Person> {
  return (await currentPerson()) ?? redirect(`/sign-in?next=${encodeURIComponent(path)}`);
}

/** For API routes. */
export async function requirePerson(): Promise<Person> {
  const person = await currentPerson();
  if (!person) throw new HttpError(401, "Your session has ended. Sign in again in another tab, then come back.");
  return person;
}
export async function requireBuilder() {
  const person = await requirePerson();
  if (!canBuild(person)) throw new HttpError(403, "Your account can view reports, but not build them.");
  return person;
}
export async function requireAdmin() {
  const person = await requirePerson();
  if (!isAdmin(person)) throw new HttpError(403, "Only administrators can do this.");
  return person;
}
