import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "@/config/env";

import * as schema from "./schema";

function connect() {
  const app = postgres(env().APP_DATABASE_URL, { max: 5, onnotice: () => {} });
  // Report queries: read only, in UTC, and stopped after 15 seconds. The role should be read only too.
  const data = postgres(env().DATA_DATABASE_URL, {
    max: 8,
    onnotice: () => {},
    connection: {
      application_name: "auralith-report-builder",
      default_transaction_read_only: true,
      statement_timeout: 15_000,
      TimeZone: "UTC",
      DateStyle: "ISO, YMD",
    },
  });
  return { app, db: drizzle(app, { schema }), data };
}

// `next dev` reloads modules, so the connections are kept on globalThis.
const store = globalThis as unknown as { auralithDb?: ReturnType<typeof connect> };

export const appDb = () => (store.auralithDb ??= connect()).db;
export const dataSql = () => (store.auralithDb ??= connect()).data;

export async function closeConnections() {
  const open = store.auralithDb;
  store.auralithDb = undefined;
  if (open) await Promise.all([open.app.end(), open.data.end()]);
}
