import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections } from "@/db";
import { backup, restore } from "@/db/backup";
import { accountLinks, auditLog, dataSources, reports, reportShares, rowRules, sessions, signInFailures, tableLinks, users } from "@/db/schema";
import { sampleReport } from "@/modules/reports/sample";

import { testDatabaseUrl } from "../database";

const url = env().APP_DATABASE_URL;
const name = new URL(url).pathname.slice(1);
const OLD = `${name}_old_version`;
let folder: string;

/** A connection of its own for each question, because restoring closes the ones that are open. */
async function ask<T extends object>(query: string, database = name) {
  const sql = postgres(testDatabaseUrl(url, database), { max: 1, onnotice: () => {} });
  try {
    return [...(await sql.unsafe<T[]>(query))];
  } finally {
    await sql.end();
  }
}

/** Everything a backup should keep, as text, so dates and JSON are compared to the last digit. */
const everything = () => ask(`
  select 'user' as kind, to_jsonb(u)::text as row from users u
  union all select 'report', to_jsonb(r)::text from reports r
  union all select 'source', to_jsonb(d)::text from data_sources d
  union all select 'link', to_jsonb(l)::text from table_links l
  union all select 'rule', to_jsonb(w)::text from row_rules w
  union all select 'share', to_jsonb(s)::text from report_shares s
  order by 1, 2`);
const databases = () => ask(`select datname from pg_database where datname like '${name}%' order by 1`);

beforeAll(async () => { folder = await mkdtemp(path.join(tmpdir(), "auralith-backup-")); });

beforeEach(async () => {
  await ask("truncate users, reports, data_sources, table_links, sign_in_failures, audit_log cascade");
  const [owner, viewer] = await appDb().insert(users).values([
    { email: "owner@example.test", name: "Zoë O'Brien", role: "admin", passwordHash: "hash" },
    { email: "viewer@example.test", name: "Viewer", role: "viewer" },
  ]).returning();
  const [source] = await appDb().insert(dataSources).values({ name: "Shop", host: "db.example.test", port: 5432, database: "shop", username: "reader", password: "sealed", tls: "verify" }).returning();
  await appDb().insert(tableLinks).values({ dataSourceId: source!.id, fromTable: "shop.sales", toTable: "shop.items", columns: [["item", "code"]], ignoreEmpty: true });
  await appDb().insert(rowRules).values({ userId: viewer!.id, dataSourceId: source!.id, tableKey: "shop.items", columnName: "code", values: ["Zoë's", null], openTables: ["shop.days"] });
  const [report] = await appDb().insert(reports).values({ dataSourceId: source!.id, name: "Sales € 日本", definition: sampleReport(), ownerId: owner!.id, revision: 7 }).returning();
  await appDb().insert(reportShares).values({ reportId: report!.id, userId: viewer!.id, canEdit: false });
  const expiresAt = new Date(Date.now() + 60_000);
  await appDb().insert(sessions).values({ tokenHash: "session", userId: owner!.id, expiresAt });
  await appDb().insert(accountLinks).values({ tokenHash: "link", userId: viewer!.id, expiresAt });
  await appDb().insert(signInFailures).values({ email: "owner@example.test" });
});

afterAll(async () => {
  await closeConnections();
  await rm(folder, { recursive: true, force: true });
  await ask(`drop database if exists ${OLD}`, "postgres");
});

describe("backup and restore", { timeout: 90_000 }, () => {
  it("brings everything back as it was, and can be undone", async () => {
    const before = await everything();
    const names = await databases();
    const made = await backup(url, folder);
    expect(made).toMatchObject({ people: 2, reports: 1 });

    await appDb().delete(reports);
    await appDb().insert(users).values({ email: "late@example.test", name: "Late", role: "builder" });
    const changed = await everything();

    const done = await restore(url, made.file, folder);
    expect(done).toMatchObject({ people: 2, reports: 1 });
    expect(await everything()).toEqual(before);
    expect(await databases()).toEqual(names);
    // The running app's own connections were closed, and it has to carry on by itself.
    expect(await appDb().select({ name: reports.name }).from(reports)).toEqual([{ name: "Sales € 日本" }]);

    await restore(url, done.saved!, folder);
    expect(await everything()).toEqual(changed);
  });

  it("doesn't bring back sessions or password links", async () => {
    await restore(url, (await backup(url, folder)).file, folder);
    expect(await ask("select (select count(*)::int from sessions) as sessions, (select count(*)::int from account_links) as links, (select count(*)::int from sign_in_failures) as failures"))
      .toEqual([{ sessions: 0, links: 0, failures: 0 }]);
  });

  it("brings the activity log back, and records the restore in it", async () => {
    const entry = { kind: "people" as const, actor: "Zoë O'Brien", actorEmail: "owner@example.test", summary: "Invited someone." };
    await appDb().insert(auditLog).values(entry);
    const { file } = await backup(url, folder);
    await appDb().insert(auditLog).values({ ...entry, summary: "Happened after the backup." });
    const { saved } = await restore(url, file, folder);
    const log = async () => (await appDb().select({ actor: auditLog.actor, summary: auditLog.summary }).from(auditLog).orderBy(auditLog.at));
    expect(await log()).toEqual([
      { actor: entry.actor, summary: entry.summary },
      { actor: "Command line", summary: expect.stringContaining(path.basename(file)) },
    ]);
    // What the restore replaced is still in the file it saved.
    await restore(url, saved!, folder);
    expect((await log()).map((item) => item.summary)).toContain("Happened after the backup.");
  });

  it("keeps other database roles out of the restored accounts", async () => {
    await restore(url, (await backup(url, folder)).file, folder);
    const reader = decodeURIComponent(new URL(env().DATA_DATABASE_URL!).username);
    expect(await ask(`select has_database_privilege('${reader}', '${name}', 'connect') as allowed`)).toEqual([{ allowed: false }]);
  });

  it("brings a backup from an older version up to date", async () => {
    const older = path.join(folder, "older-migrations");
    await cp("drizzle", older, { recursive: true });
    const journal = path.join(older, "meta", "_journal.json");
    const { entries, ...rest } = JSON.parse(await readFile(journal, "utf8")) as { entries: unknown[] };
    await writeFile(journal, JSON.stringify({ ...rest, entries: entries.slice(0, 1) }));

    await ask(`drop database if exists ${OLD}`, "postgres");
    await ask(`create database ${OLD}`, "postgres");
    const sql = postgres(testDatabaseUrl(url, OLD), { max: 1, onnotice: () => {} });
    try {
      await migrate(drizzle(sql), { migrationsFolder: older });
      await sql`insert into reports (name, definition) values ('From long ago', ${JSON.stringify(sampleReport())}::text::jsonb)`;
    } finally {
      await sql.end();
    }
    const file = path.join(folder, "older.dump");
    await writeFile(file, execFileSync("docker", ["compose", "exec", "-T", "postgres", "pg_dump", "-U", decodeURIComponent(new URL(url).username), "-Fc", OLD]));

    expect(await restore(url, file, folder)).toMatchObject({ people: 0, reports: 1 });
    expect(await appDb().select({ name: reports.name, everyone: reports.everyone }).from(reports)).toEqual([{ name: "From long ago", everyone: "none" }]);
  });

  it("refuses a backup from a newer version, and changes nothing", async () => {
    await ask("insert into drizzle.__drizzle_migrations (hash, created_at) values ('future', 99999999999999)");
    const { file } = await backup(url, folder).finally(() => ask("delete from drizzle.__drizzle_migrations where hash = 'future'"));
    const [before, names] = [await everything(), await databases()];
    await expect(restore(url, file, folder)).rejects.toThrow("newer version");
    expect(await everything()).toEqual(before);
    expect(await databases()).toEqual(names);
  });

  it("refuses a damaged or missing file, and changes nothing", async () => {
    const { file } = await backup(url, folder);
    const whole = await readFile(file);
    const damaged = path.join(folder, "damaged.dump");
    await writeFile(damaged, whole.subarray(0, whole.length - 200));
    const [before, names] = [await everything(), await databases()];
    await expect(restore(url, damaged, folder)).rejects.toThrow("nothing was changed");
    await expect(restore(url, path.join(folder, "missing.dump"), folder)).rejects.toThrow("no readable file");
    expect(await everything()).toEqual(before);
    expect(await databases()).toEqual(names);
    expect((await readdir(folder)).filter((item) => item.endsWith(".unfinished"))).toEqual([]);
  });
});
