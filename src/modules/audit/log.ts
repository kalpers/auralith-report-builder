import { and, desc, eq, sql } from "drizzle-orm";

import { appDb } from "@/db";
import { auditLog } from "@/db/schema";

import type { AuditKind } from "./kinds";

/** Who did something. Without an email address, it wasn't done from an account. */
export type Actor = { name: string; email?: string };

export const COMMAND_LINE: Actor = { name: "Command line" };
export const UNKNOWN: Actor = { name: "Unknown person" };

/**
 * Adds an entry to the activity log. Give it the transaction of the change itself, so there is never
 * one without the other. `summary` is a sentence for administrators: no passwords, links or other
 * secrets, and no names of reports that aren't shared.
 */
export async function record(db: Pick<ReturnType<typeof appDb>, "insert">, by: Actor, kind: AuditKind, summary: string) {
  await db.insert(auditLog).values({ kind, actor: by.name, actorEmail: by.email ?? null, summary });
}

export const PAGE_SIZE = 50;

/** For administrators: the newest entries, or those before the entry `before`. */
export async function listActivity({ kind, text, before }: { kind?: AuditKind; text?: string; before?: string }) {
  const { at, id, actor, actorEmail, summary } = auditLog;
  const rows = await appDb()
    .select()
    .from(auditLog)
    .where(and(
      kind && eq(auditLog.kind, kind),
      text ? sql`strpos(lower(concat_ws(' ', ${actor}, ${actorEmail}, ${summary})), lower(${text}::text)) > 0` : undefined,
      // Compared inside the database, which keeps time more precisely than JavaScript does.
      before ? sql`(${at}, ${id}) < (select b.at, b.id from audit_log b where b.id = ${before}::uuid)` : undefined,
    ))
    .orderBy(desc(at), desc(id))
    .limit(PAGE_SIZE + 1);
  return { entries: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}
