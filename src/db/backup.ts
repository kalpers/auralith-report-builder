import { spawn } from "node:child_process";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { COMMAND_LINE, record } from "@/modules/audit/log";

const MIGRATIONS = { migrationsFolder: "drizzle" };

/** Left out, so a restore can't bring back a session that was ended or a password link that was used. */
const LEFT_OUT = ["sessions", "account_links", "sign_in_failures"];

export type Counts = { people: number; reports: number };

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const stamp = () => new Date().toISOString().replaceAll(/[:.]/g, "-");
const userOf = (url: string) => decodeURIComponent(new URL(url).username);
const databaseOf = (url: string) => decodeURIComponent(new URL(url).pathname.slice(1));

/** Runs some work on one database of the server that stores the reports. */
async function on<T>(appUrl: string, database: string, work: (sql: postgres.Sql) => Promise<T>) {
  const url = new URL(appUrl);
  url.pathname = `/${encodeURIComponent(database)}`;
  const sql = postgres(url.href, { max: 1, onnotice: () => {} });
  try {
    return await work(sql);
  } finally {
    await sql.end();
  }
}

/** Runs one of PostgreSQL's own tools in its container, so nothing has to be installed and the versions match. */
async function tool(command: string[], files: { from?: string; to?: string } = {}) {
  const input = files.from === undefined ? undefined : await open(files.from, "r");
  const output = files.to === undefined ? undefined : await open(files.to, "wx", 0o600);
  try {
    return await new Promise<string>((resolve, reject) => {
      const child = spawn("docker", ["compose", "exec", "-T", "postgres", ...command], {
        stdio: [input?.fd ?? "ignore", output?.fd ?? "pipe", "pipe"],
      });
      let text = "";
      let problem = "";
      child.stdout?.on("data", (part: Buffer) => { text += part.toString(); });
      child.stderr?.on("data", (part: Buffer) => { problem += part.toString(); });
      child.on("error", () => reject(new Error("Docker could not be started. Backups run inside the PostgreSQL container.")));
      child.on("close", (code) => (code === 0 ? resolve(text) : reject(new Error(`${command[0]} failed: ${problem.trim()}`))));
    });
  } finally {
    await input?.close();
    await output?.close();
  }
}

/** The tools use the container and the app uses an address. Stops when those are two different servers. */
async function checkServer(appUrl: string) {
  const question = "select system_identifier::text as id from pg_control_system()";
  const inside = (await tool(["psql", "-U", userOf(appUrl), "-d", "postgres", "-Atc", question])).trim();
  const [outside] = await on(appUrl, "postgres", (sql) => sql.unsafe<{ id: string }[]>(question));
  if (inside !== outside?.id) {
    throw new Error("APP_DATABASE_URL is not the PostgreSQL server from docker-compose.yml. Use that server's own backup tools.");
  }
}

async function count(sql: postgres.Sql): Promise<Counts> {
  const [row] = await sql<Counts[]>`select (select count(*)::int from users) as people, (select count(*)::int from reports) as reports`;
  return row!;
}

/** Writes a database to a file. The file only gets its name once all of it can be read back. */
async function dump(appUrl: string, database: string, file: string) {
  const unfinished = `${file}.unfinished`;
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await tool(
      ["pg_dump", "-U", userOf(appUrl), "-d", database, "-Fc", "--no-owner", "--no-acl", ...LEFT_OUT.map((table) => `--exclude-table-data=public.${table}`)],
      { to: unfinished },
    );
    await tool(["pg_restore", "-f", "/dev/null"], { from: unfinished });
    await rename(unfinished, file);
  } catch (error) {
    await rm(unfinished, { force: true });
    throw error;
  }
}

/** Saves all accounts and reports to a new file in `folder`. */
export async function backup(appUrl: string, folder: string) {
  await checkServer(appUrl);
  const counts = await on(appUrl, databaseOf(appUrl), async (sql) => {
    const [found] = await sql`select to_regclass('public.users') is not null as ready`;
    if (!found?.ready) throw new Error('There is nothing to back up yet. Run "npm run db:setup" first.');
    return count(sql);
  });
  const file = path.join(folder, `auralith-${stamp()}.dump`);
  await dump(appUrl, databaseOf(appUrl), file);
  return { file, ...counts };
}

/** Checks a restored database, and brings one from an older version of the app up to date. */
async function bringUpToDate(sql: postgres.Sql) {
  const [found] = await sql`select to_regclass('public.reports') is not null and to_regclass('drizzle.__drizzle_migrations') is not null as ours`;
  if (!found?.ours) throw new Error("This file is not a backup of Auralith Report Builder.");
  const [newest] = await sql`select max(created_at)::text as at from drizzle.__drizzle_migrations`;
  const known = Math.max(...readMigrationFiles(MIGRATIONS).map((migration) => migration.folderMillis));
  if (Number(newest?.at) > known) throw new Error("This backup comes from a newer version of the app. Update the app, then restore it.");
  await migrate(drizzle(sql), MIGRATIONS);
}

/** Puts `incoming` in the place of `current` in one step, and closes the connections that are in the way. */
async function swap(server: postgres.Sql, current: string, incoming: string, aside: string) {
  const [exists] = await server`select 1 from pg_database where datname = ${current}`;
  for (let attempt = 1; ; attempt++) {
    try {
      await server.begin(async (sql) => {
        await sql`select pg_terminate_backend(pid) from pg_stat_activity where datname in (${current}, ${incoming})`;
        if (exists) await sql.unsafe(`alter database ${quote(current)} rename to ${quote(aside)}`);
        await sql.unsafe(`alter database ${quote(incoming)} rename to ${quote(current)}`);
      });
      return Boolean(exists);
    } catch (error) {
      // 55006: someone connected again just before the rename.
      if ((error as { code?: string }).code !== "55006" || attempt === 3) throw error;
    }
  }
}

/**
 * Replaces all accounts and reports with those in `file`. The file is restored next to the current
 * database and takes its place only when that worked. What it replaces is saved to `folder` first.
 */
export async function restore(appUrl: string, file: string, folder: string) {
  await (await open(file, "r").catch(() => { throw new Error(`There is no readable file at ${file}.`); })).close();
  await checkServer(appUrl);
  const current = databaseOf(appUrl);
  const time = stamp();
  const incoming = `${current}_restoring`;
  const aside = `${current}_replaced_${time}`;

  return on(appUrl, "postgres", async (server) => {
    // One may be left from a restore that was interrupted.
    await server.unsafe(`drop database if exists ${quote(incoming)}`);
    await server.unsafe(`create database ${quote(incoming)} template template0`);
    let counts: Counts;
    let replaced: boolean;
    try {
      // As in setup: the role that reads report data has no business here.
      await server.unsafe(`revoke connect on database ${quote(incoming)} from public`);
      await tool(["pg_restore", "-U", userOf(appUrl), "-d", incoming, "--no-owner", "--no-acl", "--single-transaction"], { from: file }).catch((error: Error) => {
        throw new Error(`The backup could not be restored, so nothing was changed. ${error.message}`);
      });
      counts = await on(appUrl, incoming, async (sql) => {
        await bringUpToDate(sql);
        await record(drizzle(sql), COMMAND_LINE, "backups", `Restored all accounts and reports from ${path.basename(file)}. The entries before this one come from that backup.`);
        return count(sql);
      });
      replaced = await swap(server, current, incoming, aside);
    } catch (error) {
      await server.unsafe(`drop database if exists ${quote(incoming)} with (force)`);
      throw error;
    }
    if (!replaced) return { ...counts, saved: undefined };

    // Nobody can reach the old database by now, so this has everything up to the last save.
    const saved = path.join(folder, `before-restore-${time}.dump`);
    await dump(appUrl, aside, saved).catch((error: Error) => {
      throw new Error(`The backup was restored, but the earlier data could not be saved to a file. It is still in the database ${aside}. ${error.message}`);
    });
    await server.unsafe(`drop database ${quote(aside)}`);
    return { ...counts, saved };
  });
}
