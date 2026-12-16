import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { appDb } from "@/db";
import { dataSources, reports, reportShares, users } from "@/db/schema";
import { HttpError, noReport } from "@/http/errors";
import { accessTo, canBuild, type Access, type Everyone } from "@/modules/accounts/roles";
import type { Person } from "@/modules/accounts/sign-in";
import { ReportError } from "@/modules/query/formula";
import { findSource } from "@/modules/sources/sources";

import { emptyDefinition, type ReportDefinition } from "./definition";

const ownShare = (person: Person) => and(eq(reportShares.reportId, reports.id), eq(reportShares.userId, person.id));

/** The reports a person may open, newest first. */
export async function listReports(person: Person) {
  const rows = await appDb()
    .select({ report: reports, canEdit: reportShares.canEdit, owner: users.name, dataSource: dataSources.name })
    .from(reports)
    .leftJoin(reportShares, ownShare(person))
    .leftJoin(users, eq(users.id, reports.ownerId))
    .leftJoin(dataSources, eq(dataSources.id, reports.dataSourceId))
    .orderBy(desc(reports.updatedAt));
  return rows.flatMap(({ report, canEdit, owner, dataSource }) => {
    const access = accessTo(person, { ...report, canEdit });
    if (!access) return [];
    return [{
      id: report.id,
      name: report.name,
      updatedAt: report.updatedAt.toISOString(),
      pages: report.definition.pages.length,
      visuals: report.definition.pages.reduce((count, page) => count + page.visuals.length, 0),
      access,
      owner: report.ownerId === person.id ? undefined : (owner ?? undefined),
      /** Empty: the database in .env. Viewers don't learn where the data is. */
      dataSource: canBuild(person) ? (dataSource ?? undefined) : undefined,
    }];
  });
}

const LEVEL: Record<Access, number> = { view: 1, edit: 2, owner: 3 };

/** A report, for someone with at least this access. Without any, it looks as if the report doesn't exist. */
export async function getReport(person: Person, id: string, needed: Access = "view") {
  const [row] = await appDb()
    .select({ report: reports, canEdit: reportShares.canEdit })
    .from(reports)
    .leftJoin(reportShares, ownShare(person))
    .where(eq(reports.id, id));
  const access = row && accessTo(person, { ...row.report, canEdit: row.canEdit });
  if (!access) throw noReport();
  if (LEVEL[access] < LEVEL[needed]) {
    throw new HttpError(403, needed === "owner" ? "Only the report's owner can do this." : "You can view this report, but not change it.");
  }
  return { ...row.report, access };
}

export async function createReport(person: Person, name: string, dataSourceId: string | null, definition: ReportDefinition = emptyDefinition()) {
  if (!canBuild(person)) throw new HttpError(403, "Your account can view reports, but not make them.");
  if (dataSourceId) await findSource(dataSourceId);
  const [report] = await appDb().insert(reports).values({ name, definition, dataSourceId, ownerId: person.id }).returning({ id: reports.id });
  return report!.id;
}

/** Saves over `revision`, and returns the new revision. */
export async function saveReport(person: Person, id: string, revision: number, name: string, definition: ReportDefinition) {
  await getReport(person, id, "edit");
  const [saved] = await appDb()
    .update(reports)
    .set({ name, definition, revision: sql`${reports.revision} + 1`, updatedAt: new Date() })
    .where(and(eq(reports.id, id), eq(reports.revision, revision)))
    .returning({ revision: reports.revision });
  if (!saved) throw new HttpError(409, "This report was changed in another window.");
  return saved.revision;
}

export async function deleteReport(person: Person, id: string) {
  await getReport(person, id, "owner");
  await appDb().delete(reports).where(eq(reports.id, id));
}

export type Sharing = { everyone: Everyone; shares: { userId: string; canEdit: boolean }[] };

/** How a report is shared, and the people it can be shared with. */
export async function getSharing(person: Person, id: string) {
  const report = await getReport(person, id, "owner");
  const [shares, people] = await Promise.all([
    appDb().select({ userId: reportShares.userId, canEdit: reportShares.canEdit }).from(reportShares).where(eq(reportShares.reportId, id)),
    appDb()
      .select({ id: users.id, name: users.name, email: users.email, role: users.role })
      .from(users)
      .where(and(isNull(users.disabledAt), ne(users.id, person.id)))
      .orderBy(asc(users.name)),
  ]);
  const known = new Set(people.map((item) => item.id));
  return { everyone: report.everyone, shares: shares.filter((share) => known.has(share.userId)), people };
}

export async function setSharing(person: Person, id: string, { everyone, shares }: Sharing) {
  await getReport(person, id, "owner");
  const ids = shares.map((share) => share.userId);
  if (new Set(ids).size !== ids.length || ids.includes(person.id)) throw new ReportError("Each person can be listed once, without you.");
  await appDb().transaction(async (tx) => {
    // Locks the report, so two changes at once can't mix.
    await tx.update(reports).set({ everyone }).where(eq(reports.id, id));
    const known = ids.length ? await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, ids), isNull(users.disabledAt))) : [];
    if (known.length !== ids.length) throw new ReportError("Someone on the list no longer has an account.");
    await tx.delete(reportShares).where(eq(reportShares.reportId, id));
    if (shares.length) await tx.insert(reportShares).values(shares.map((share) => ({ reportId: id, ...share })));
  });
}
