import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "@/config/env";
import type { DataAddress, Database } from "@/modules/sources/engines/database";
import { openPostgres, openPostgresUrl } from "@/modules/sources/engines/postgres";
import { openSnowflake } from "@/modules/sources/engines/snowflake";
import { openSqlServer } from "@/modules/sources/engines/sql-server";

import * as schema from "./schema";

function connect() {
  const { DATA_DATABASE_URL } = env();
  const app = postgres(env().APP_DATABASE_URL, { max: 5, onnotice: () => {} });
  return { app, db: drizzle(app, { schema }), data: DATA_DATABASE_URL ? openPostgresUrl(DATA_DATABASE_URL, 8) : undefined };
}

/** Connects to a database that was added in the app. */
const OPEN: Record<DataAddress["engine"], (address: DataAddress, max: number) => Database> = { postgres: openPostgres, sqlserver: openSqlServer, snowflake: openSnowflake };
export const connectToData = (address: DataAddress, max = 5): Database => OPEN[address.engine](address, max);

// `next dev` reloads modules, so the connections are kept on globalThis.
type Pool = { version: string; database: Database };
const store = globalThis as unknown as { auralithDb?: ReturnType<typeof connect>; auralithPools?: Map<string, Pool> };
const pools = () => (store.auralithPools ??= new Map());

export const appDb = () => (store.auralithDb ??= connect()).db;
/** The database in .env, if it has one. */
export const builtInData = (): Database | undefined => (store.auralithDb ??= connect()).data;
/** The same, for tests that compare with SQL written by hand. */
export const dataSql = () => (store.auralithDb ??= connect()).data!.sql;

/** The connections to an added database. A new `version` replaces them, once their queries are done. */
export function dataPool(id: string, version: string, address: () => DataAddress): Database {
  const open = pools().get(id);
  if (open?.version === version) return open.database;
  const database = connectToData(address());
  pools().set(id, { version, database });
  void open?.database.close(20);
  return database;
}

export function closeDataPool(id: string) {
  void pools().get(id)?.database.close(20);
  pools().delete(id);
}

export async function closeConnections() {
  const open = store.auralithDb;
  const added = [...pools().values()];
  store.auralithDb = undefined;
  pools().clear();
  await Promise.all(added.map(({ database }) => database.close()));
  if (open) await Promise.all([open.app.end(), open.data?.close()]);
}
