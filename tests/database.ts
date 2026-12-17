import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

/** Where a test database lives: on the same server as the app's own, under another name. */
export function testDatabaseUrl(appUrl: string, name: string) {
  const url = new URL(appUrl);
  url.pathname = `/${name}`;
  return url.href;
}

/** Makes a test database if needed, brings it up to date and empties it. */
export async function resetTestDatabase(appUrl: string, name: string) {
  // Every server has a database called postgres, so this works before the test database exists.
  const server = postgres(testDatabaseUrl(appUrl, "postgres"), { max: 1, onnotice: () => {} });
  const [found] = await server`select 1 from pg_database where datname = ${name}`;
  if (!found) await server.unsafe(`create database ${name}`);
  await server.end();

  const test = postgres(testDatabaseUrl(appUrl, name), { max: 1, onnotice: () => {} });
  await migrate(drizzle(test), { migrationsFolder: "drizzle" });
  await test`truncate users, reports, data_sources, table_links, field_names, sign_in_failures, audit_log cascade`;
  await test.end();
}
