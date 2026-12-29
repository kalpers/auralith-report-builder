import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { appDb } from "@/db";
import { dataSources, reports, reportShares, users } from "@/db/schema";
import { HttpError, noReport } from "@/http/errors";
import { accessTo, canBuild, type Access, type Everyone } from "@/modules/accounts/roles";
import type { Person } from "@/modules/accounts/sign-in";
import { record } from "@/modules/audit/log";
import { difference, listed, who } from "@/modules/audit/words";
import { ReportError } from "@/modules/query/formula";
import { builtInName, findSource } from "@/modules/sources/sources";

import { emptyDefinition, REPORT_NAME_LENGTH, type ReportDefinition } from "./definition";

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

const requireBuilder = (person: Person) => {
  if (!canBuild(person)) throw new HttpError(403, "Your account can view reports, but not make them.");
};

export async function createReport(person: Person, name: string, dataSourceId: string | null, definition: ReportDefinition = emptyDefinition()) {
  requireBuilder(person);
  if (dataSourceId) await findSource(dataSourceId);
  else if (builtInName() === undefined) throw new ReportError("Choose the database this report gets its data from.");
  const [report] = await appDb().insert(reports).values({ name, definition, dataSourceId, ownerId: person.id }).returning({ id: reports.id });
  return report!.id;
}

/** Copies a report this person may open, as it was last saved. The copy is theirs, and shared with nobody. */
export async function copyReport(person: Person, id: string) {
  const { name, definition, dataSourceId } = await getReport(person, id);
  requireBuilder(person);
  const suffix = " copy";
  const [copy] = await appDb()
    .insert(reports)
    .values({ name: `${name.slice(0, REPORT_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`, definition, dataSourceId, ownerId: person.id })
    .returning({ id: reports.id });
  return copy!.id;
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
  await appDb().transaction(async (tx) => {
    const [report] = await tx.select({ name: reports.name, everyone: reports.everyone }).from(reports).where(eq(reports.id, id)).for("update");
    if (!report) return;
    const [share] = await tx.select({ userId: reportShares.userId }).from(reportShares).where(eq(reportShares.reportId, id)).limit(1);
    await tx.delete(reports).where(eq(reports.id, id));
    // Administrators read the log, and don't see private reports.
    await record(tx, person, "reports", share || report.everyone !== "none" ? `Deleted the shared report "${report.name}".` : "Deleted a private report.");
  });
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

const EVERYONE_MAY: Record<Everyone, string> = { none: "only people on its list may open it", view: "everyone may view it", edit: "everyone may edit it" };

/** What changed in who may open a report, in words. Empty: nothing. */
function sharingChange(before: Sharing, after: Sharing, people: Map<string, string>): string {
  const had = new Map(before.shares.map((share) => [share.userId, share.canEdit]));
  const given = (canEdit: boolean) =>
    listed(after.shares.filter((share) => share.canEdit === canEdit && had.get(share.userId) !== canEdit).map((share) => people.get(share.userId)!));
  const { removed } = difference([...had.keys()], after.shares.map((share) => share.userId));
  return [
    before.everyone !== after.everyone && EVERYONE_MAY[after.everyone],
    given(false) && `may view it: ${given(false)}`,
    given(true) && `may edit it: ${given(true)}`,
    removed.length > 0 && `no longer on its list: ${listed(removed.map((id) => people.get(id)!))}`,
  ].filter(Boolean).join("; ");
}

export async function setSharing(person: Person, id: string, { everyone, shares }: Sharing) {
  await getReport(person, id, "owner");
  const ids = shares.map((share) => share.userId);
  if (new Set(ids).size !== ids.length || ids.includes(person.id)) throw new ReportError("Each person can be listed once, without you.");
  await appDb().transaction(async (tx) => {
    // Locks the report, so two changes at once can't mix.
    const [report] = await tx.select({ name: reports.name, everyone: reports.everyone }).from(reports).where(eq(reports.id, id)).for("update");
    if (!report) throw noReport();
    await tx.update(reports).set({ everyone }).where(eq(reports.id, id));
    const before = await tx.select({ userId: reportShares.userId, canEdit: reportShares.canEdit }).from(reportShares).where(eq(reportShares.reportId, id));
    const involved = [...new Set([...ids, ...before.map((share) => share.userId)])];
    const found = involved.length ? await tx.select().from(users).where(inArray(users.id, involved)) : [];
    const known = found.filter((user) => !user.disabledAt && ids.includes(user.id));
    if (known.length !== ids.length) throw new ReportError("Someone on the list no longer has an account.");
    await tx.delete(reportShares).where(eq(reportShares.reportId, id));
    if (shares.length) await tx.insert(reportShares).values(shares.map((share) => ({ reportId: id, ...share })));
    const change = sharingChange({ everyone: report.everyone, shares: before }, { everyone, shares }, new Map(found.map((user) => [user.id, who(user)])));
    if (change) await record(tx, person, "reports", `Changed who can open "${report.name}": ${change}.`);
  });
}
