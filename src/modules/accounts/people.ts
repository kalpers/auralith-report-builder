import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";

import { env } from "@/config/env";
import { appDb } from "@/db";
import { accountLinks, reports, sessions, users } from "@/db/schema";
import { HttpError } from "@/http/errors";
import { ReportError } from "@/modules/query/formula";

import type { Role } from "./roles";
import { hashSecret, newSecret } from "./secrets";

type Database = Pick<ReturnType<typeof appDb>, "select" | "insert" | "update" | "delete" | "execute">;

const INVITATION_DAYS = 7;

/** Makes a link to choose a password. An older link for the same person stops working. */
async function makeLink(db: Database, userId: string): Promise<string> {
  const secret = newSecret();
  const values = { tokenHash: hashSecret(secret), expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000) };
  await db.insert(accountLinks).values({ userId, ...values }).onConflictDoUpdate({ target: accountLinks.userId, set: values });
  return new URL(`/welcome/${secret}`, env().APP_BASE_URL).href;
}

/** Changes to who is an administrator go one at a time, so two can't remove each other. */
const lockPeople = (db: Database) => db.execute(sql`select pg_advisory_xact_lock(7203300)`);

const activeAdmin = and(eq(users.role, "admin"), isNull(users.disabledAt), isNotNull(users.passwordHash));

export async function listPeople() {
  const rows = await appDb()
    .select({
      id: users.id, name: users.name, email: users.email, role: users.role, disabledAt: users.disabledAt,
      joined: isNotNull(users.passwordHash).mapWith(Boolean), reports: count(reports.id),
    })
    .from(users)
    .leftJoin(reports, eq(reports.ownerId, users.id))
    .groupBy(users.id)
    .orderBy(asc(users.name), asc(users.email));
  return rows.map(({ disabledAt, ...row }) => ({ ...row, disabled: disabledAt !== null }));
}
export type ListedPerson = Awaited<ReturnType<typeof listPeople>>[number];

export async function invite(input: { email: string; name: string; role: Role }): Promise<string> {
  return appDb().transaction(async (tx) => {
    const [user] = await tx.insert(users).values(input).onConflictDoNothing().returning({ id: users.id });
    if (!user) throw new ReportError("Someone already has an account with this email address.");
    return makeLink(tx, user.id);
  });
}

export async function newLink(userId: string): Promise<string> {
  return appDb().transaction(async (tx) => {
    const [user] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), isNull(users.disabledAt)));
    if (!user) throw new HttpError(404, "There is no such active account.");
    return makeLink(tx, userId);
  });
}

export async function changePerson(userId: string, change: { role?: Role; disabled?: boolean }) {
  await appDb().transaction(async (tx) => {
    await lockPeople(tx);
    const [changed] = await tx
      .update(users)
      .set({ ...(change.role && { role: change.role }), ...(change.disabled !== undefined && { disabledAt: change.disabled ? new Date() : null }) })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (!changed) throw new HttpError(404, "There is no such account.");
    const [admins] = await tx.select({ total: count() }).from(users).where(activeAdmin);
    if (!admins!.total) throw new ReportError("There has to be at least one active administrator.");
    if (change.disabled) {
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      await tx.delete(accountLinks).where(eq(accountLinks.userId, userId));
    }
  });
}

/** Moves the reports of someone who can no longer look after them to an administrator. */
export async function takeOverReports(userId: string, adminId: string) {
  await appDb().transaction(async (tx) => {
    const [owner] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    if (!owner) throw new HttpError(404, "There is no such account.");
    if (!owner.disabledAt && owner.role !== "viewer") throw new ReportError("Only the reports of turned-off accounts and viewers can be taken over.");
    await tx.update(reports).set({ ownerId: adminId }).where(eq(reports.ownerId, userId));
  });
}

/**
 * For the command line: makes the first administrator, or a new link for one who is locked out.
 * Returns undefined when neither applies.
 */
export async function administratorLink(input: { email: string; name?: string }): Promise<string | undefined> {
  return appDb().transaction(async (tx) => {
    await lockPeople(tx);
    const [existing] = await tx.select().from(users).where(eq(users.email, input.email));
    if (existing) return existing.role === "admin" && !existing.disabledAt ? makeLink(tx, existing.id) : undefined;
    const [admins] = await tx.select({ total: count() }).from(users).where(activeAdmin);
    if (admins!.total || !input.name) return undefined;
    const [user] = await tx.insert(users).values({ email: input.email, name: input.name, role: "admin" }).returning({ id: users.id });
    await tx.update(reports).set({ ownerId: user!.id }).where(isNull(reports.ownerId));
    return makeLink(tx, user!.id);
  });
}
