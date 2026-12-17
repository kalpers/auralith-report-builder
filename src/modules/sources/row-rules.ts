import { and, asc, eq, isNull } from "drizzle-orm";

import { appDb } from "@/db";
import { rowRules, users } from "@/db/schema";
import { HttpError } from "@/http/errors";
import { record, type Actor } from "@/modules/audit/log";
import { difference, listed, who } from "@/modules/audit/words";
import { introspect } from "@/modules/model/introspect";
import { withLinks } from "@/modules/model/links";
import { ruleReach, type RowRule } from "@/modules/model/row-rules";
import { findColumn } from "@/modules/model/types";
import { ReportError } from "@/modules/query/formula";

import { listLinks } from "./links";
import type { RowRuleChange, RowRuleInput } from "./rules";
import { openSource, sourceName } from "./sources";

const ofSource = (sourceId: string | null) => (sourceId === null ? isNull(rowRules.dataSourceId) : eq(rowRules.dataSourceId, sourceId));
const { id, tableKey: table, columnName: column, values, openTables } = rowRules;
const rule = { id, table, column, values, openTables };

/** The rules that limit what a person sees in a database. Empty: the one in .env. */
export const rulesFor = async (person: { id: string }, sourceId: string | null): Promise<RowRule[]> =>
  appDb().select(rule).from(rowRules).where(and(eq(rowRules.userId, person.id), ofSource(sourceId))).orderBy(asc(table), asc(column));

/** For administrators: every rule on a database, with the person it is for. */
export async function listRules(sourceId: string | null) {
  return appDb()
    .select({ ...rule, person: { name: users.name, email: users.email, role: users.role } })
    .from(rowRules)
    .innerJoin(users, eq(users.id, rowRules.userId))
    .where(ofSource(sourceId))
    .orderBy(asc(users.name), asc(users.email), asc(table), asc(column));
}
export type ListedRule = Awaited<ReturnType<typeof listRules>>[number];

/** Checks the field, and returns what to save. Only tables the rule can't limit can be opened. */
async function checked(sourceId: string | null, field: { table: string; column: string }, change: RowRuleChange): Promise<RowRuleChange> {
  const [catalog, links] = await Promise.all([introspect(await openSource(sourceId)), listLinks(sourceId)]);
  const model = withLinks(catalog, links);
  const found = findColumn(model, field.table, field.column);
  if (!found) throw new ReportError(`The database has no ${field.table}.${field.column} that can be read. Reload the page.`);
  if (found.type === "date") throw new ReportError("A rule can't use a date. Choose another field.");
  const outside = new Set(ruleReach(model, field.table).outside.map((item) => item.key));
  return { values: [...new Set(change.values)], openTables: [...new Set(change.openTables)].filter((key) => outside.has(key)) };
}

const asWords = (allowed: (string | null)[]) => listed(allowed.map((value) => value ?? "(blank)"));

export async function addRule({ dataSourceId, userId, table, column, ...change }: RowRuleInput, by: Actor) {
  const [person] = await appDb().select({ name: users.name, email: users.email }).from(users).where(and(eq(users.id, userId), isNull(users.disabledAt)));
  if (!person) throw new HttpError(404, "There is no such active account.");
  const saved = await checked(dataSourceId, { table, column }, change);
  return appDb().transaction(async (tx) => {
    const [added] = await tx
      .insert(rowRules)
      .values({ dataSourceId, userId, tableKey: table, columnName: column, ...saved })
      .onConflictDoNothing()
      .returning({ id: rowRules.id });
    if (!added) throw new ReportError(`${person.name} already has a rule for this field. Change that one.`);
    const inFull = saved.openTables.length ? ` Shown in full: ${listed(saved.openTables)}.` : "";
    await record(tx, by, "row-rules", `Limited ${who(person)} in "${await sourceName(dataSourceId, tx)}" to rows where ${table}.${column} is ${asWords(saved.values)}.${inFull}`);
    return { id: added.id };
  });
}

const gone = () => new HttpError(404, "This rule was already removed. Reload the page.");

export async function changeRule(ruleId: string, change: RowRuleChange, by: Actor) {
  const [found] = await appDb().select().from(rowRules).where(eq(rowRules.id, ruleId));
  if (!found) throw gone();
  const saved = await checked(found.dataSourceId, { table: found.tableKey, column: found.columnName }, change);
  await appDb().transaction(async (tx) => {
    const [before] = await tx
      .select({ ...rule, person: { name: users.name, email: users.email } })
      .from(rowRules)
      .innerJoin(users, eq(users.id, rowRules.userId))
      .where(eq(rowRules.id, ruleId))
      .for("update", { of: rowRules });
    if (!before) throw gone();
    await tx.update(rowRules).set(saved).where(eq(rowRules.id, ruleId));
    const rows = difference(before.values, saved.values);
    const tables = difference(before.openTables, saved.openTables);
    const changes = [
      rows.added.length > 0 && `now also sees ${asWords(rows.added)}`,
      rows.removed.length > 0 && `no longer sees ${asWords(rows.removed)}`,
      tables.added.length > 0 && `now shown in full: ${listed(tables.added)}`,
      tables.removed.length > 0 && `no longer shown in full: ${listed(tables.removed)}`,
    ].filter(Boolean);
    if (!changes.length) return;
    await record(tx, by, "row-rules", `Changed the rule for ${who(before.person)} on ${before.table}.${before.column} in "${await sourceName(found.dataSourceId, tx)}": ${changes.join("; ")}.`);
  });
}

export async function removeRule(ruleId: string, by: Actor) {
  await appDb().transaction(async (tx) => {
    const [removed] = await tx.delete(rowRules).where(eq(rowRules.id, ruleId)).returning();
    if (!removed) throw gone();
    const [person] = await tx.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, removed.userId));
    const place = `${removed.tableKey}.${removed.columnName} in "${await sourceName(removed.dataSourceId, tx)}"`;
    await record(tx, by, "row-rules", `Removed the rule for ${who(person!)} on ${place}. It limited them to ${asWords(removed.values)}.`);
  });
}
