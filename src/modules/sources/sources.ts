import { randomUUID } from "node:crypto";

import { asc, count, eq } from "drizzle-orm";

import { env } from "@/config/env";
import { appDb, builtInData, closeDataPool, connectToData, dataPool } from "@/db";
import { dataSources, reports } from "@/db/schema";
import { HttpError } from "@/http/errors";
import { record, type Actor } from "@/modules/audit/log";
import { ReportError } from "@/modules/query/formula";

import type { DataAddress, Database, Refusal } from "./engines/database";
import { ENGINE_NAMES, type DataSourceInput, type TlsMode } from "./rules";
import { seal, unseal } from "./secret-box";

type Row = typeof dataSources.$inferSelect;
type Login = Omit<DataSourceInput, "name" | "warehouse" | "role"> & Pick<DataAddress, "warehouse" | "role">;

const SSL: Record<TlsMode, DataAddress["ssl"]> = { off: false, encrypt: "require", verify: "verify-full" };

/** The name of the database in .env, if it has one. */
export function builtInName(): string | undefined {
  const { DATA_DATABASE_URL: url } = env();
  return url && decodeURIComponent(new URL(url).pathname.slice(1));
}

function key() {
  const { DATA_SOURCE_KEY } = env();
  if (!DATA_SOURCE_KEY) {
    throw new ReportError('To keep database passwords safe, the app needs a key in .env. Run "npm run env:create" to add it, then restart the app.');
  }
  return DATA_SOURCE_KEY;
}

/** In Docker, the server that stores the reports has another address. See `reachedAt` in config/env.ts. */
function addressOf({ engine, tls, host, port, database, username, password, warehouse, role }: Login): DataAddress {
  const { written, reached } = env().APP_SERVER;
  const sameName = (address: string) => address.replace(/^localhost:/, "127.0.0.1:");
  const [there, at] = reached.split(":");
  const moved = engine === "postgres" && sameName(`${host}:${port}`) === sameName(written) && at;
  return { engine, database, username, password, warehouse, role, host: moved ? there! : host, port: moved ? Number(at) : port, ssl: SSL[tls] };
}

export async function findSource(id: string): Promise<Row> {
  const [row] = await appDb().select().from(dataSources).where(eq(dataSources.id, id));
  if (!row) throw new HttpError(404, "This database was removed. Reload the page.");
  return row;
}

/** What people call a database, for the activity log. Inside a transaction, give it that. */
export async function sourceName(id: string | null, db: Pick<ReturnType<typeof appDb>, "select"> = appDb()): Promise<string> {
  if (id === null) return builtInName() ?? "the database in .env";
  const [row] = await db.select({ name: dataSources.name }).from(dataSources).where(eq(dataSources.id, id));
  return row?.name ?? "a removed database";
}

function passwordOf(row: Row): string {
  const password = unseal(row.password, key(), row.id);
  if (password === undefined) {
    throw new ReportError(`The password of the database "${row.name}" was saved with another key than the one in .env. An administrator has to enter it again on the Databases page.`);
  }
  return password;
}

/** A read-only connection to a database people report on, and how long its answers may be kept. Empty: the one in .env. */
export async function openForReports(id: string | null): Promise<{ database: Database; keepMinutes: number }> {
  if (id === null) {
    const database = builtInData();
    if (!database) throw new ReportError("This needs the database that was set in .env, which is no longer there. An administrator can put DATA_DATABASE_URL back and restart the app.");
    return { database, keepMinutes: env().DATA_KEEP_MINUTES };
  }
  // Read each time, so a change counts at once, also when another copy of the app made it.
  const row = await findSource(id);
  return { database: dataPool(id, row.updatedAt.toISOString(), () => addressOf({ ...row, password: passwordOf(row) })), keepMinutes: row.keepMinutes };
}

export const openSource = async (id: string | null): Promise<Database> => (await openForReports(id)).database;

/** For builders, who choose where a new report gets its data. */
export async function sourceChoices(): Promise<{ id: string | null; name: string }[]> {
  const rows = await appDb().select({ id: dataSources.id, name: dataSources.name }).from(dataSources).orderBy(asc(dataSources.name));
  const name = builtInName();
  return name === undefined ? rows : [{ id: null, name }, ...rows];
}

/** For administrators. Never with the password. */
export async function listSources() {
  const { id, name, engine, host, port, database, username, tls, warehouse, role, keepMinutes } = dataSources;
  return appDb()
    .select({ id, name, engine, host, port, database, username, tls, warehouse, role, keepMinutes, reports: count(reports.id) })
    .from(dataSources)
    .leftJoin(reports, eq(reports.dataSourceId, id))
    .groupBy(id)
    .orderBy(asc(name));
}
export type ListedSource = Awaited<ReturnType<typeof listSources>>[number];

/** Why a connection failed, in words that help someone fix it. Other errors stay as they are. */
function explained(error: unknown, refusal: Refusal | undefined, { engine, host, port, database, tls }: Login): unknown {
  if (engine === "snowflake") {
    const { code = "", message } = error as { code?: string; message: string };
    if (code === "CONNECT_KEY") return new ReportError("This private key can't be read. Paste the whole file, with its BEGIN and END lines. A key with a passphrase doesn't work.");
    if (refusal === "wrong-login") return new ReportError("Snowflake refused this user and key. Check the account's address and the user name, and that the user has the public key that belongs to this private key.");
    // About the warehouse, role or database. Snowflake says it best, and only administrators see it.
    if ((error as Error).name === "SnowflakeError" && !code.startsWith("CONNECT_") && refusal !== "too-slow") return new ReportError(`Snowflake answered: ${message.slice(0, 300)}`);
    if (refusal === "too-slow") return new ReportError("Snowflake took longer than 15 seconds. Its warehouse may have been starting, so try again.");
  }
  if (refusal === "wrong-login") return new ReportError("The server refused this user name and password.");
  if (refusal === "no-database") return new ReportError(`The server has no database called "${database}"${engine === "sqlserver" ? ", or this user isn't allowed to open it" : ""}.`);
  if (refusal === "not-allowed") return new ReportError(`This user isn't allowed to open the database "${database}".`);
  if (refusal === "too-many-connections") return new ReportError("The server has too many connections open. Try again in a moment.");
  // For web addresses, the reason is one step further back.
  const { code = "" } = (engine === "snowflake" ? ((error as Error).cause ?? error) : error) as { code?: string };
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
  const database = connectToData(addressOf(login), 1);
  try {
    const { accounts, writes } = await database.risks();
    // Builders can read everything in a database they report on, and here that would be password hashes.
    if (accounts) throw new ReportError("This is where Auralith keeps its accounts and reports, so it can't be reported on.");
    const { tables } = (await database.catalog()).model;
    if (!tables.length) throw new ReportError(`This user can't read any tables in "${login.database}". Give it SELECT on the tables to report on.`);
    const warning = login.engine !== "postgres"
      ? `This user can also change data. ${ENGINE_NAMES[login.engine]} can't make a connection read only, so use a user that can only read.`
      : "This user can also change data. Auralith only reads, but a user that can only read is safer.";
    return { tables: tables.length, ...(writes && { warning }) };
  } catch (error) {
    throw explained(error, database.refusal(error), login);
  } finally {
    await database.close(1);
  }
}

const taken = () => new ReportError("There already is a database with this name.");
const codeOf = (error: unknown) => (error as { cause?: { code?: string } }).cause?.code;

/** Empty settings are kept as nothing, and only the kind that uses them keeps them. */
const settled = <T extends Omit<DataSourceInput, "password">>(input: T) => {
  const only = (value?: string) => (input.engine === "snowflake" && value) || null;
  return { ...input, warehouse: only(input.warehouse), role: only(input.role) };
};

export async function addSource({ password, ...input }: DataSourceInput, by: Actor) {
  const rest = settled(input);
  const id = randomUUID();
  const sealed = seal(password, key(), id);
  const checked = await check({ ...rest, password });
  await appDb().transaction(async (tx) => {
    const [added] = await tx.insert(dataSources).values({ ...rest, id, password: sealed }).onConflictDoNothing().returning({ id: dataSources.id });
    if (!added) throw taken();
    await record(tx, by, "databases", `Added the ${ENGINE_NAMES[rest.engine]} database "${rest.name}": ${rest.database} at ${rest.host}:${rest.port}, as the user ${rest.username}.`);
  });
  return { id, ...checked };
}

const PARTS = { name: "name", engine: "kind", host: "server", port: "port", database: "database", username: "user", tls: "encryption", warehouse: "warehouse", role: "role", keepMinutes: "minutes to keep answers" } as const;

/** What changed in a database's settings, in words. Never the password itself. */
function connectionChange(before: Row, after: Omit<Row, "id" | "password" | "createdAt" | "updatedAt" | "keepMinutes"> & { keepMinutes?: number }, newPassword: boolean): string {
  const changed = (Object.keys(PARTS) as (keyof typeof PARTS)[]).filter((part) => after[part] !== undefined && before[part] !== after[part]);
  return [...changed.map((part) => `${PARTS[part]} from ${before[part] ?? "(none)"} to ${after[part] ?? "(none)"}`), ...(newPassword ? ["password typed again"] : [])].join(", ");
}

export async function changeSource(id: string, { password, ...input }: DataSourceInput, by: Actor) {
  const rest = settled(input);
  const row = await findSource(id);
  // The saved password only ever goes to the server it was entered for, and as well protected as then.
  const sameServer = (["engine", "host", "port", "username", "tls"] as const).every((part) => row[part] === rest[part]);
  if (!password && !sameServer) throw new ReportError("Enter the password again, because it would go to another server or be sent in another way.");

  const reconnects = password !== "" || (["database", "warehouse", "role"] as const).some((part) => row[part] !== rest[part]);
  const checked = reconnects ? await check({ ...rest, password: password || passwordOf(row) }) : {};
  try {
    await appDb().transaction(async (tx) => {
      const [before] = await tx.select().from(dataSources).where(eq(dataSources.id, id)).for("update");
      if (!before) throw new HttpError(404, "This database was removed. Reload the page.");
      await tx
        .update(dataSources)
        .set({ ...rest, ...(password && { password: seal(password, key(), id) }), updatedAt: new Date() })
        .where(eq(dataSources.id, id));
      const change = connectionChange(before, rest, password !== "");
      if (change) await record(tx, by, "databases", `Changed the database "${before.name}": ${change}.`);
    });
  } catch (error) {
    throw codeOf(error) === "23505" ? taken() : error;
  }
  return checked;
}

export async function removeSource(id: string, by: Actor) {
  try {
    await appDb().transaction(async (tx) => {
      const [removed] = await tx.delete(dataSources).where(eq(dataSources.id, id)).returning({ name: dataSources.name });
      if (removed) await record(tx, by, "databases", `Removed the database "${removed.name}", with its table links, field names and row rules.`);
    });
  } catch (error) {
    if (codeOf(error) !== "23503") throw error;
    throw new ReportError("Reports still use this database. Delete those first. Other people's private reports count too.");
  }
  closeDataPool(id);
}
