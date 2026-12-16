import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "@/config/env";

import * as schema from "./schema";

/** Report queries: read only, in UTC, and stopped after 15 seconds. The role should be read only too. */
const REPORTING = {
  onnotice: () => {},
  connection: {
    application_name: "auralith-report-builder",
    default_transaction_read_only: true,
    statement_timeout: 15_000,
    TimeZone: "UTC",
    DateStyle: "ISO, YMD",
  },
};

function connect() {
  const app = postgres(env().APP_DATABASE_URL, { max: 5, onnotice: () => {} });
  return { app, db: drizzle(app, { schema }), data: postgres(env().DATA_DATABASE_URL, { ...REPORTING, max: 8 }) };
}

export type DataAddress = { host: string; port: number; database: string; username: string; password: string; ssl: "require" | "verify-full" | false };

/** Connects to a database that was added in the app. Connections nobody uses are closed after a minute. */
export const connectToData = (address: DataAddress, max = 5) => postgres({ ...address, ...REPORTING, max, idle_timeout: 60, connect_timeout: 10 });

// `next dev` reloads modules, so the connections are kept on globalThis.
type Pool = { version: string; sql: postgres.Sql };
const store = globalThis as unknown as { auralithDb?: ReturnType<typeof connect>; auralithPools?: Map<string, Pool> };
const pools = () => (store.auralithPools ??= new Map());

export const appDb = () => (store.auralithDb ??= connect()).db;
export const dataSql = () => (store.auralithDb ??= connect()).data;

/** The connections to an added database. A new `version` replaces them, once their queries are done. */
export function dataPool(id: string, version: string, address: () => DataAddress): postgres.Sql {
  const open = pools().get(id);
  if (open?.version === version) return open.sql;
  const sql = connectToData(address());
  pools().set(id, { version, sql });
  void open?.sql.end({ timeout: 20 });
  return sql;
}

export function closeDataPool(id: string) {
  void pools().get(id)?.sql.end({ timeout: 20 });
  pools().delete(id);
}

export async function closeConnections() {
  const open = store.auralithDb;
  const added = [...pools().values()];
  store.auralithDb = undefined;
  pools().clear();
  await Promise.all(added.map(({ sql }) => sql.end()));
  if (open) await Promise.all([open.app.end(), open.data.end()]);
}
