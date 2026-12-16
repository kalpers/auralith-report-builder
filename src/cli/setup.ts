import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { env } from "@/config/env";
import { reports, users } from "@/db/schema";
import { loadSampleData } from "@/db/sample-data";
import { sampleReport } from "@/modules/reports/sample";

const SAMPLE = "sample_sales";

/** Gets the databases ready. Safe to run again: it replaces the sample data and never touches reports. */
async function main() {
  const appUrl = new URL(env().APP_DATABASE_URL);
  const dataUrl = new URL(env().DATA_DATABASE_URL);
  const app = postgres(appUrl.href, { max: 1, onnotice: () => {} });
  try {
    const db = drizzle(app);
    await migrate(db, { migrationsFolder: "drizzle" });
    console.log("Report storage is ready.");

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
    const [exists] = await app`select 1 from pg_database where datname = ${SAMPLE}`;
    if (!exists) await app.unsafe(`create database ${SAMPLE}`);
    await app.unsafe(`revoke connect on database "${appUrl.pathname.slice(1).replaceAll('"', '""')}" from public`);

    const adminUrl = new URL(appUrl);
    adminUrl.pathname = `/${SAMPLE}`;
    const sample = postgres(adminUrl.href, { max: 1, onnotice: () => {} });
    try {
      const made = await loadSampleData(sample, new Date());
      await sample.unsafe(`grant usage on schema sales to ${quoted}; grant select on all tables in schema sales to ${quoted}`);
      console.log(`Sample data is ready: ${made.orders} orders with ${made.items} items.`);
    } finally {
      await sample.end();
    }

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

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
