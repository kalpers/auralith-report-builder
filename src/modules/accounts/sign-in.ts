import { and, count, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";

import { appDb } from "@/db";
import { accountLinks, sessions, signInFailures, users } from "@/db/schema";
import { logError } from "@/http/error-log";
import { HttpError } from "@/http/errors";
import { record, UNKNOWN } from "@/modules/audit/log";
import { who } from "@/modules/audit/words";
import { ReportError } from "@/modules/query/formula";

import { hashPassword, verifyPassword } from "./password-hash";
import type { Role } from "./roles";
import { passwordProblem } from "./rules";
import { hashSecret, newSecret } from "./secrets";

export type Person = { id: string; name: string; email: string; role: Role };

export const SESSION_DAYS = 14;
const MOST_FAILURES = 10;
const FAILURE_MINUTES = 15;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

const person = { id: users.id, name: users.name, email: users.email, role: users.role };

async function startSession(userId: string) {
  const secret = newSecret();
  await appDb().delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await appDb().insert(sessions).values({ tokenHash: hashSecret(secret), userId, expiresAt: later(SESSION_DAYS * 24 * 60) });
  return secret;
}

/** Checks a password, and stops guessing after ten wrong tries in fifteen minutes. */
async function checkPassword(email: string, password: string) {
  const db = appDb();
  const since = later(-FAILURE_MINUTES);
  await db.delete(signInFailures).where(lt(signInFailures.at, since));
  // Recorded before the check and one at a time for each address, so tries at the same moment can't slip past the limit.
  const attempt = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7203301, hashtext(${email}))`);
    const [failures] = await tx.select({ total: count() }).from(signInFailures).where(and(eq(signInFailures.email, email), gt(signInFailures.at, since)));
    if (failures!.total >= MOST_FAILURES) return undefined;
    const [added] = await tx.insert(signInFailures).values({ email }).returning({ id: signInFailures.id });
    return added;
  });
  if (!attempt) throw new HttpError(429, "Too many wrong tries. Wait 15 minutes and try again.");
  const [user] = await db.select().from(users).where(and(eq(users.email, email), isNull(users.disabledAt)));
  // Without an account it does the same work, so the time taken doesn't tell who has one.
  if (!(await verifyPassword(password, user?.passwordHash ?? null)) || !user) {
    // Not waited for, so the time taken doesn't tell who has an account. An address without one isn't
    // recorded: people type passwords there by mistake, and strangers could fill the log.
    if (user) void record(db, UNKNOWN, "sign-in", `Typed a wrong password for ${who(user)}.`).catch((error: unknown) => logError(error, "activity log"));
    return undefined;
  }
  await db.delete(signInFailures).where(eq(signInFailures.id, attempt.id));
  return user;
}

export async function signIn(email: string, password: string): Promise<string> {
  const user = await checkPassword(email, password);
  if (!user) throw new HttpError(401, "The email address or password is wrong.");
  await record(appDb(), user, "sign-in", "Signed in.");
  return startSession(user.id);
}

export async function personForSession(secret: string): Promise<Person | undefined> {
  const [found] = await appDb()
    .select(person)
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashSecret(secret)), gt(sessions.expiresAt, new Date()), isNull(users.disabledAt)));
  return found;
}

export const signOut = async (secret: string) => {
  await appDb().delete(sessions).where(eq(sessions.tokenHash, hashSecret(secret)));
};

/** The person a link belongs to, while it works. */
export async function personForLink(secret: string): Promise<Person | undefined> {
  const [found] = await appDb()
    .select(person)
    .from(accountLinks)
    .innerJoin(users, eq(users.id, accountLinks.userId))
    .where(and(eq(accountLinks.tokenHash, hashSecret(secret)), gt(accountLinks.expiresAt, new Date()), isNull(users.disabledAt)));
  return found;
}

/** Uses up a link to set a password. It also ends the person's other sessions. */
export async function redeemLink(secret: string, password: string): Promise<string> {
  const owner = await personForLink(secret);
  if (!owner) throw new HttpError(404, "This link was used or has run out. Ask an administrator for a new one.");
  const problem = passwordProblem(password, owner);
  if (problem) throw new ReportError(problem);
  const passwordHash = await hashPassword(password);
  await appDb().transaction(async (tx) => {
    const [used] = await tx.delete(accountLinks).where(eq(accountLinks.tokenHash, hashSecret(secret))).returning();
    if (!used) throw new HttpError(404, "This link was already used.");
    await tx.update(users).set({ passwordHash }).where(eq(users.id, owner.id));
    await tx.delete(sessions).where(eq(sessions.userId, owner.id));
    await tx.delete(signInFailures).where(eq(signInFailures.email, owner.email));
    await record(tx, owner, "sign-in", "Chose a password with their link, and signed in.");
  });
  return startSession(owner.id);
}

export async function changePassword(current: Person, session: string, oldPassword: string, newPassword: string) {
  if (!(await checkPassword(current.email, oldPassword))) throw new ReportError("Your current password is wrong.");
  const problem = passwordProblem(newPassword, current);
  if (problem) throw new ReportError(problem);
  const passwordHash = await hashPassword(newPassword);
  await appDb().transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, current.id));
    await tx.delete(accountLinks).where(eq(accountLinks.userId, current.id));
    await tx.delete(sessions).where(and(eq(sessions.userId, current.id), ne(sessions.tokenHash, hashSecret(session))));
    await record(tx, current, "sign-in", "Changed their password.");
  });
}
