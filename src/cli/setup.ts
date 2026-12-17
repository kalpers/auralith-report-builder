import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { env } from "@/config/env";
import { dataSources, reports, users } from "@/db/schema";
import { loadSampleData } from "@/db/sample-data";
import { loadSampleSupport } from "@/db/sample-support";
import { sampleReport } from "@/modules/reports/sample";
import { seal } from "@/modules/sources/secret-box";

const SAMPLE = "sample_sales";
const SECOND_SAMPLE = "sample_support";

/** Gets the databases ready. Safe to run again: it replaces the sample data and never touches reports. */
async function main() {
  const appUrl = new URL(env().APP_DATABASE_URL);
  const { DATA_DATABASE_URL } = env();
  const app = postgres(appUrl.href, { max: 1, onnotice: () => {} });
  try {
    const db = drizzle(app);
    await migrate(db, { migrationsFolder: "drizzle" });
    console.log("Report storage is ready.");

    if (!DATA_DATABASE_URL) {
      console.log("There is no DATA_DATABASE_URL, so no sample data was loaded. Add the databases to report on in the app.");
      return;
    }
    const dataUrl = new URL(DATA_DATABASE_URL);
    // The sample is only ever written to its own database, on the server that stores the reports.
    if (dataUrl.host !== appUrl.host || dataUrl.pathname !== `/${SAMPLE}`) {
      console.log("DATA_DATABASE_URL is your own database, so no sample data was loaded and nothing there was changed.");
      return;
    }

    const role = decodeURIComponent(dataUrl.username);
    const password = decodeURIComponent(dataUrl.password);
    if (role === decodeURIComponent(appUrl.username)) throw new Error("DATA_DATABASE_URL needs a role of its own, not the administrator.");
    const quoted = `"${role.replaceAll('"', '""')}"`;
    const literal = `'${password.replaceAll("'", "''")}'`;
    const [known] = await app`select 1 from pg_roles where rolname = ${role}`;
    await app.unsafe(`${known ? "alter" : "create"} role ${quoted} login nosuperuser password ${literal}`);
    await app.unsafe(`revoke connect on database "${appUrl.pathname.slice(1).replaceAll('"', '""')}" from public`);

    /** Fills a sample database, and lets the role for reports read it. */
    const fill = async <Made>(name: string, schema: string, load: (sql: postgres.Sql, today: Date) => Promise<Made>) => {
      const [exists] = await app`select 1 from pg_database where datname = ${name}`;
      if (!exists) await app.unsafe(`create database ${name}`);
      const adminUrl = new URL(appUrl);
      adminUrl.pathname = `/${name}`;
      const sample = postgres(adminUrl.href, { max: 1, onnotice: () => {} });
      try {
        const made = await load(sample, new Date());
        await sample.unsafe(`grant usage on schema ${schema} to ${quoted}; grant select on all tables in schema ${schema} to ${quoted}`);
        return made;
      } finally {
        await sample.end();
      }
    };
    const made = await fill(SAMPLE, "sales", loadSampleData);
    const { tickets } = await fill(SECOND_SAMPLE, "support", loadSampleSupport);
    console.log(`Sample data is ready: ${made.orders} orders with ${made.items} items, and ${tickets} support tickets.`);
    await addSecondSample(db, role, password);

    const [first] = await db.select({ id: reports.id }).from(reports).limit(1);
    if (!first) {
      // Before there are accounts it has no owner, and the first administrator gets it.
      const [admin] = await db.select({ id: users.id }).from(users).where(eq(users.role, "admin")).limit(1);
      await db.insert(reports).values({ name: "Furniture sales", definition: sampleReport(), ownerId: admin?.id });
      console.log("Added a sample report.");
    }
  } finally {
    await app.end();
  }
}

/** Puts the second sample on the Databases page, or gives it the role's new password. */
async function addSecondSample(db: ReturnType<typeof drizzle>, username: string, password: string) {
  const { DATA_SOURCE_KEY: key, APP_SERVER: server } = env();
  if (!key) {
    console.log('To add databases in the app, run "npm run env:create". It adds the key that is missing in .env.');
    return;
  }
  // As written in .env, so it works in Docker and outside.
  const { hostname: host, port } = new URL(`postgres://${server.written}`);
  const place = { host, port: Number(port || 5432), database: SECOND_SAMPLE, username };
  const rows = await db.select().from(dataSources);
  const known = rows.find((row) => row.host === place.host && row.port === place.port && row.database === place.database && row.username === username);
  if (known) {
    await db.update(dataSources).set({ password: seal(password, key, known.id), updatedAt: new Date() }).where(eq(dataSources.id, known.id));
  } else if (!rows.length) {
    const id = randomUUID();
    await db.insert(dataSources).values({ ...place, id, name: "Customer support (sample)", password: seal(password, key, id), tls: "off" });
    console.log("Added the support tickets as a second database.");
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
