import { randomUUID } from "node:crypto";

import { asc, eq, isNull } from "drizzle-orm";

import { appDb } from "@/db";
import { tableLinks } from "@/db/schema";
import { HttpError } from "@/http/errors";
import { record, type Actor } from "@/modules/audit/log";
import { listed } from "@/modules/audit/words";
import { introspect } from "@/modules/model/introspect";
import { asRelationship, linkProblem, withLinks, type TableLink } from "@/modules/model/links";
import { reachableFrom } from "@/modules/model/types";
import { matchesSql, repeatedSql } from "@/modules/query/compile";
import { ReportError } from "@/modules/query/formula";

import type { TableLinkInput } from "./rules";
import { openSource, sourceName } from "./sources";

/** The links added to a database, oldest first. Empty: the one in .env. */
export async function listLinks(sourceId: string | null): Promise<TableLink[]> {
  const { id, fromTable: from, toTable: to, columns, dataSourceId, createdAt } = tableLinks;
  return appDb()
    .select({ id, from, to, columns })
    .from(tableLinks)
    .where(sourceId === null ? isNull(dataSourceId) : eq(dataSourceId, sourceId))
    .orderBy(asc(createdAt), asc(id));
}

const asWords = ({ from, to, columns }: Omit<TableLink, "id">, database: string) =>
  `from ${from} to ${to} in "${database}", where ${listed(columns.map((pair) => pair.join(" = ")))}`;

const codeOf = (error: unknown) => (error as { code?: string }).code;
const tooSlow = (error: unknown) => codeOf(error) === "57014";

/** Checks a link against the data, then saves it. Returns how many rows find their match, unless counting takes too long. */
export async function addLink({ dataSourceId, from, to, columns }: TableLinkInput, by: Actor): Promise<{ total?: number; matched?: number }> {
  const sql = await openSource(dataSourceId);
  const [catalog, links] = await Promise.all([introspect(sql), listLinks(dataSourceId)]);
  const link: TableLink = { id: randomUUID(), from, to, columns };
  const problem = linkProblem(catalog, link);
  if (problem) throw new ReportError(problem);
  const model = withLinks(catalog, links);
  if (reachableFrom(model, from).has(to)) {
    throw new ReportError(`${from} already leads to ${to}, directly or through other tables, so another link would never be used.`);
  }

  const edge = asRelationship(catalog, link);
  const names = columns.map(([, name]) => name).join(" and ");
  try {
    if (!edge.link!.unique && (await sql.unsafe(repeatedSql(model, edge))).length) {
      throw new ReportError(`Several rows of ${to} have the same ${names}, so totals would count twice. The second table needs one row for each value. Does the link go the other way, or does it need another pair of columns?`);
    }
  } catch (error) {
    if (tooSlow(error)) throw new ReportError(`Checking that ${names} never repeats in ${to} took longer than 15 seconds. A unique index on it in the database makes this check unnecessary.`);
    throw explained(error);
  }
  const [counts] = await sql.unsafe<{ total: number; matched: number }[]>(matchesSql(model, edge)).catch((error: unknown) => {
    if (tooSlow(error)) return [];
    throw explained(error);
  });
  await appDb().transaction(async (tx) => {
    await tx.insert(tableLinks).values({ id: link.id, dataSourceId, fromTable: from, toTable: to, columns });
    await record(tx, by, "databases", `Added a table link ${asWords(link, await sourceName(dataSourceId, tx))}.`);
  });
  return { ...counts };
}

function explained(error: unknown): unknown {
  // No "equals" for these types, no order to group them by, or two ways of comparing text.
  if (/^(42883|42P2[12]|42725)$/.test(codeOf(error) ?? "")) return new ReportError("The database can't compare these columns. Choose others.");
  return error;
}

export async function removeLink(id: string, by: Actor) {
  await appDb().transaction(async (tx) => {
    const [removed] = await tx.delete(tableLinks).where(eq(tableLinks.id, id)).returning();
    if (!removed) throw new HttpError(404, "This link was already removed. Reload the page.");
    const { fromTable: from, toTable: to, columns } = removed;
    await record(tx, by, "databases", `Removed the table link ${asWords({ from, to, columns }, await sourceName(removed.dataSourceId, tx))}.`);
  });
}
