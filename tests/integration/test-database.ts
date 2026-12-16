import { loadEnvConfig } from "@next/env";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { vi } from "vitest";

/** Accounts and reports made by tests go to their own database, never next to real ones. */
const TEST_DATABASE = "auralith_reports_test";

const url = new URL(loadEnvConfig(process.cwd()).combinedEnv.APP_DATABASE_URL!);
const server = postgres(url.href, { max: 1, onnotice: () => {} });
const [found] = await server`select 1 from pg_database where datname = ${TEST_DATABASE}`;
if (!found) await server.unsafe(`create database ${TEST_DATABASE}`);
await server.end();

url.pathname = `/${TEST_DATABASE}`;
const test = postgres(url.href, { max: 1, onnotice: () => {} });
await migrate(drizzle(test), { migrationsFolder: "drizzle" });
await test`truncate users, reports, sign_in_failures cascade`;
await test.end();

vi.stubEnv("APP_DATABASE_URL", url.href);
vi.stubEnv("APP_BASE_URL", "http://localhost:3300");
