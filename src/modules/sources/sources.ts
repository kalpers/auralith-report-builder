import { randomUUID } from "node:crypto";

import { asc, count, eq } from "drizzle-orm";
import type { Sql } from "postgres";

import { env } from "@/config/env";
import { appDb, closeDataPool, connectToData, dataPool, dataSql, type DataAddress } from "@/db";
import { dataSources, reports } from "@/db/schema";
import { HttpError } from "@/http/errors";
import { introspect } from "@/modules/model/introspect";
import { ReportError } from "@/modules/query/formula";

import type { DataSourceInput, TlsMode } from "./rules";
import { seal, unseal } from "./secret-box";

type Row = typeof dataSources.$inferSelect;
type Login = Omit<DataSourceInput, "name">;

const SSL: Record<TlsMode, DataAddress["ssl"]> = { off: false, encrypt: "require", verify: "verify-full" };

/** The name of the database in .env, which is always there. */
export const builtInName = () => decodeURIComponent(new URL(env().DATA_DATABASE_URL).pathname.slice(1));

function key() {
  const { DATA_SOURCE_KEY } = env();
  if (!DATA_SOURCE_KEY) {
    throw new ReportError('To keep database passwords safe, the app needs a key in .env. Run "npm run env:create" to add it, then restart the app.');
  }
  return DATA_SOURCE_KEY;
}

/** In Docker, the server that stores the reports has another address. See `reachedAt` in config/env.ts. */
function addressOf({ tls, host, port, ...login }: Login): DataAddress {
  const { written, reached } = env().APP_SERVER;
  const sameName = (address: string) => address.replace(/^localhost:/, "127.0.0.1:");
  const [there, at] = reached.split(":");
  const moved = sameName(`${host}:${port}`) === sameName(written) && at;
  return { ...login, host: moved ? there! : host, port: moved ? Number(at) : port, ssl: SSL[tls] };
}

export async function findSource(id: string): Promise<Row> {
  const [row] = await appDb().select().from(dataSources).where(eq(dataSources.id, id));
  if (!row) throw new HttpError(404, "This database was removed. Reload the page.");
  return row;
}

function passwordOf(row: Row): string {
  const password = unseal(row.password, key(), row.id);
  if (password === undefined) {
    throw new ReportError(`The password of the database "${row.name}" was saved with another key than the one in .env. An administrator has to enter it again on the Databases page.`);
  }
  return password;
}

/** A read-only connection to a database people report on. Empty: the one in .env. */
export async function openSource(id: string | null): Promise<Sql> {
  if (id === null) return dataSql();
  // Read each time, so a change counts at once, also when another copy of the app made it.
  const row = await findSource(id);
  return dataPool(id, row.updatedAt.toISOString(), () => addressOf({ ...row, password: passwordOf(row) }));
}

/** For builders, who choose where a new report gets its data. */
export async function sourceChoices(): Promise<{ id: string | null; name: string }[]> {
  const rows = await appDb().select({ id: dataSources.id, name: dataSources.name }).from(dataSources).orderBy(asc(dataSources.name));
  return [{ id: null, name: builtInName() }, ...rows];
}

/** For administrators. Never with the password. */
export async function listSources() {
  const { id, name, host, port, database, username, tls } = dataSources;
  return appDb()
    .select({ id, name, host, port, database, username, tls, reports: count(reports.id) })
    .from(dataSources)
    .leftJoin(reports, eq(reports.dataSourceId, id))
    .groupBy(id)
    .orderBy(asc(name));
}
export type ListedSource = Awaited<ReturnType<typeof listSources>>[number];

/** Why a connection failed, in words that help someone fix it. Other errors stay as they are. */
function explained(error: unknown, { host, port, database, tls }: Login): unknown {
  const { code = "" } = error as { code?: string };
  if (/^28/.test(code)) return new ReportError("The server refused this user name and password.");
  if (code === "3D000") return new ReportError(`The server has no database called "${database}".`);
  if (code === "42501") return new ReportError(`This user isn't allowed to open the database "${database}".`);
  if (code === "53300") return new ReportError("The server has too many connections open. Try again in a moment.");
  if (/CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)/.test(code)) {
    return new ReportError("The server's certificate can't be checked: it is self-signed, out of date or made for another address.");
  }
  if (tls !== "off" && /^(SSL_NOT_SUPPORTED|ECONNRESET|CONNECTION_CLOSED|EPROTO|ERR_SSL)/.test(code)) {
    return new ReportError("The server doesn't accept encrypted connections. Turn them on there, or choose no encryption if you trust the network.");
  }
  if (/^(ENOTFOUND|EAI_AGAIN)$/.test(code)) return new ReportError(`There is no server called "${host}".`);
  if (/^(E[A-Z]+|CONNECT_TIMEOUT|CONNECTION_\w+)$/.test(code)) return new ReportError(`Nothing answers at ${host}, port ${port}. Check the address, and that the database is running.`);
  return error;
}

/** Tries a connection before it is saved. Returns what the administrator should know about it. */
async function check(login: Login): Promise<{ tables: number; warning?: string }> {
  const sql = connectToData(addressOf(login), 1);
  try {
    const [found] = await sql<{ accounts: boolean; writes: boolean }[]>`
      select to_regclass('public.account_links') is not null and to_regclass('public.sign_in_failures') is not null as accounts,
        exists (
          select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where c.relkind in ('r', 'p') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
            and has_schema_privilege(n.oid, 'USAGE') and has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
        ) as writes`;
    // Builders can read everything in a database they report on, and here that would be password hashes.
    if (found!.accounts) throw new ReportError("This is where Auralith keeps its accounts and reports, so it can't be reported on.");
    const { tables } = (await introspect(sql)).model;
    if (!tables.length) throw new ReportError(`This user can't read any tables in "${login.database}". Give it SELECT on the tables to report on.`);
    const warning = "This user can also change data. Auralith only reads, but a user that can only read is safer.";
    return { tables: tables.length, ...(found!.writes && { warning }) };
  } catch (error) {
    throw explained(error, login);
  } finally {
    await sql.end({ timeout: 1 });
  }
}

const taken = () => new ReportError("There already is a database with this name.");
const codeOf = (error: unknown) => (error as { cause?: { code?: string } }).cause?.code;

export async function addSource({ password, ...rest }: DataSourceInput) {
  const id = randomUUID();
  const sealed = seal(password, key(), id);
  const checked = await check({ ...rest, password });
  const [added] = await appDb().insert(dataSources).values({ ...rest, id, password: sealed }).onConflictDoNothing().returning({ id: dataSources.id });
  if (!added) throw taken();
  return { id, ...checked };
}

export async function changeSource(id: string, { password, ...rest }: DataSourceInput) {
  const row = await findSource(id);
  // The saved password only ever goes to the server it was entered for, and as well protected as then.
  const sameServer = (["host", "port", "username", "tls"] as const).every((part) => row[part] === rest[part]);
  if (!password && !sameServer) throw new ReportError("Enter the password again, because it would go to another server or be sent in another way.");

  const reconnects = password !== "" || row.database !== rest.database;
  const checked = reconnects ? await check({ ...rest, password: password || passwordOf(row) }) : {};
  try {
    const [saved] = await appDb()
      .update(dataSources)
      .set({ ...rest, ...(password && { password: seal(password, key(), id) }), updatedAt: new Date() })
      .where(eq(dataSources.id, id))
      .returning({ id: dataSources.id });
    if (!saved) throw new HttpError(404, "This database was removed. Reload the page.");
  } catch (error) {
    throw codeOf(error) === "23505" ? taken() : error;
  }
  return checked;
}

export async function removeSource(id: string) {
  try {
    await appDb().delete(dataSources).where(eq(dataSources.id, id));
  } catch (error) {
    if (codeOf(error) !== "23503") throw error;
    throw new ReportError("Reports still use this database. Delete those first. Other people's private reports count too.");
  }
  closeDataPool(id);
}
