import { randomBytes, randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { env } from "@/config/env";
import { appDb, closeConnections } from "@/db";
import { freshSqlServerDatabase, loadSqlServerSample } from "@/db/sample-sql-server";
import { dataSources } from "@/db/schema";
import { seal } from "@/modules/sources/secret-box";

const DATABASE = "sample_sales";

/** Fills the SQL Server test container with the sample sales data, and puts it on the Databases page. */
async function main() {
  const { SQLSERVER_PASSWORD: admin, DATA_SOURCE_KEY: key, DATA_DATABASE_URL } = env();
  if (!admin || !key) throw new Error('Run "npm run env:create" first. It adds what is missing in .env.');
  const server = { host: "127.0.0.1", port: 5436 };
  const reader = { username: "report_reader", password: DATA_DATABASE_URL ? decodeURIComponent(new URL(DATA_DATABASE_URL).password) : `Aa1${randomBytes(18).toString("hex")}` };
  await freshSqlServerDatabase({ ...server, password: admin }, DATABASE, reader);
  const made = await loadSqlServerSample({ ...server, password: admin }, DATABASE, new Date());
  console.log(`SQL Server has the sample data: ${made.orders} orders with ${made.items} items.`);

  const rows = await appDb().select().from(dataSources);
  const known = rows.find((row) => row.engine === "sqlserver" && row.host === server.host && row.port === server.port && row.database === DATABASE);
  const id = known?.id ?? randomUUID();
  const password = seal(reader.password, key, id);
  if (known) await appDb().update(dataSources).set({ username: reader.username, password, updatedAt: new Date() }).where(eq(dataSources.id, id));
  else await appDb().insert(dataSources).values({ ...server, id, name: "Furniture sales on SQL Server (sample)", engine: "sqlserver", database: DATABASE, username: reader.username, password, tls: "encrypt" });
  console.log('Choose "Furniture sales on SQL Server (sample)" when you make a report.');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeConnections);
