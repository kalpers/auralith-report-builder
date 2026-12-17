import mssql from "mssql";

import { makeSampleData } from "./sample-data";

export type Admin = { host: string; port: number; password: string };

/** Runs work as the administrator of the test server. */
export async function asSqlServerAdmin<T>({ host, port, password }: Admin, database: string, work: (pool: mssql.ConnectionPool) => Promise<T>): Promise<T> {
  const pool = await new mssql.ConnectionPool({
    server: host, port, database, user: "sa", password, requestTimeout: 120_000,
    options: { encrypt: true, trustServerCertificate: true },
  }).connect();
  return work(pool).finally(() => pool.close());
}

const name = (text: string) => `[${text.replaceAll("]", "]]")}]`;
const literal = (text: string) => `N'${text.replaceAll("'", "''")}'`;

/** Makes a database empty again, with a user that may only read it. */
export async function freshSqlServerDatabase(admin: Admin, database: string, reader: { username: string; password: string }) {
  await asSqlServerAdmin(admin, "master", async (pool) => {
    await pool.batch(`if db_id(${literal(database)}) is not null alter database ${name(database)} set single_user with rollback immediate`);
    await pool.batch(`drop database if exists ${name(database)}`);
    await pool.batch(`create database ${name(database)}`);
    const verb = `if suser_id(${literal(reader.username)}) is null create login ${name(reader.username)} with password = ${literal(reader.password)}, check_policy = off
      else alter login ${name(reader.username)} with password = ${literal(reader.password)}, check_policy = off`;
    await pool.batch(verb);
  });
  await asSqlServerAdmin(admin, database, (pool) =>
    pool.batch(`create user ${name(reader.username)} for login ${name(reader.username)}; alter role db_datareader add member ${name(reader.username)}`));
}

const TABLES: Record<keyof ReturnType<typeof makeSampleData>, string> = {
  calendar: "date date, is_weekend bit",
  regions: "id int, region nvarchar(50), country nvarchar(50)",
  channels: "id int, channel nvarchar(50)",
  products: "id int, category nvarchar(50), product nvarchar(100), unit_cost decimal(10, 2)",
  customers: "id int, customer nvarchar(100), segment nvarchar(50), region_id int",
  orders: "id int, order_date date, customer_id int, channel_id int, is_returned bit",
  order_items: "id int, order_id int, product_id int, quantity int, unit_price decimal(10, 2), discount decimal(4, 2)",
  marketing_spend: "id int, spend_date date, region_id int, channel_id int, amount decimal(12, 2)",
};
const LINKS = [
  ["customers", "region_id", "regions", "id"],
  ["orders", "order_date", "calendar", "date"], ["orders", "customer_id", "customers", "id"], ["orders", "channel_id", "channels", "id"],
  ["order_items", "order_id", "orders", "id"], ["order_items", "product_id", "products", "id"],
  ["marketing_spend", "spend_date", "calendar", "date"], ["marketing_spend", "region_id", "regions", "id"], ["marketing_spend", "channel_id", "channels", "id"],
] as const;

/** Makes the same sample tables as in PostgreSQL, in an empty database. */
export async function loadSqlServerSample(admin: Admin, database: string, today: Date) {
  const data = makeSampleData(today);
  await asSqlServerAdmin(admin, database, async (pool) => {
    await pool.batch("create schema sales");
    for (const [table, columns] of Object.entries(TABLES)) {
      const required = columns.replace(/(,\s(?=[a-z_]+ [a-z]))|$/g, " not null$1");
      await pool.batch(`create table sales.${table} (${required}, primary key (${table === "calendar" ? "date" : "id"}))`);
      const names = [...columns.matchAll(/(?:^|, )([a-z_]+) [a-z]/g)].map((match) => match[1]).join(", ");
      await pool.request()
        .input("rows", mssql.NVarChar(mssql.MAX), JSON.stringify(data[table as keyof typeof data]))
        .query(`insert into sales.${table} (${names}) select ${names} from openjson(@rows) with (${columns})`);
    }
    for (const [from, column, to, key] of LINKS) await pool.batch(`alter table sales.${from} add foreign key (${column}) references sales.${to} (${key})`);
  });
  return { orders: data.orders.length, items: data.order_items.length };
}
