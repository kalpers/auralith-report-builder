import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { env } from "@/config/env";
import { appDb, builtInData, closeConnections } from "@/db";
import { dataSources, users } from "@/db/schema";
import { getModel, runQuery } from "@/modules/query/run";
import type { QuerySpec } from "@/modules/reports/definition";
import { createReport, deleteReport, getReport } from "@/modules/reports/store";
import type { Database } from "@/modules/sources/engines/database";
import { dataSourceSchema, type DataSourceInput } from "@/modules/sources/rules";
import { addSource, changeSource, listSources, openSource, removeSource, sourceChoices } from "@/modules/sources/sources";

import { testDatabaseUrl } from "../database";

/** Someone without row rules. */
const anyone = { id: randomUUID() };
const by = { name: "Ada", email: "ada@example.test" };

/** A database with the same table names as the sample, and other numbers. Any mix-up shows at once. */
const TWIN = "auralith_twin_test";
const reader = new URL(env().DATA_DATABASE_URL!);
const admin = new URL(env().APP_DATABASE_URL);
const login: DataSourceInput = {
  engine: "postgres", name: "Twin", host: reader.hostname, port: Number(reader.port), database: TWIN, tls: "off",
  username: decodeURIComponent(reader.username), password: decodeURIComponent(reader.password),
};
const asAdmin = { username: decodeURIComponent(admin.username), password: decodeURIComponent(admin.password) };

const spec: QuerySpec = {
  dimensions: [{ table: "sales.regions", column: "region" }], values: [{ type: "column", table: "sales.marketing_spend", column: "amount", agg: "sum" }],
  filters: [], measures: [], sort: "category", limit: 100,
};
const BY_HAND = `select r.region, sum(s.amount)::float8 as amount from sales.marketing_spend s join sales.regions r on r.id = s.region_id group by 1 order by 1`;
const rowsOf = async (id: string | null) => (await runQuery(anyone, id, spec)).rows.map(([region, amount]) => [region, Number(amount)]);
const byHand = (database: Database) => database.read(BY_HAND);

async function onServer(database: string, work: (sql: postgres.Sql) => Promise<unknown>) {
  const sql = postgres(testDatabaseUrl(admin.href, database), { max: 1, onnotice: () => {} });
  await work(sql).finally(() => sql.end());
}

let twin: string;

beforeAll(async () => {
  await onServer("postgres", async (sql) => {
    await sql.unsafe(`drop database if exists ${TWIN} with (force)`);
    await sql.unsafe(`create database ${TWIN}`);
  });
  await onServer(TWIN, (sql) => sql.unsafe(`
    create schema sales;
    create table sales.regions (id int primary key, region text not null);
    create table sales.marketing_spend (id int primary key, region_id int not null references sales.regions, amount numeric not null);
    insert into sales.regions values (1, 'North'), (2, 'Moon');
    insert into sales.marketing_spend values (1, 1, 10), (2, 1, 5.5), (3, 2, 7);
    grant usage on schema sales to ${login.username};
    grant select on all tables in schema sales to ${login.username};`));
  twin = (await addSource(login, by)).id;
});

afterAll(async () => {
  await closeConnections();
  await onServer("postgres", (sql) => sql.unsafe(`drop database if exists ${TWIN} with (force)`));
});

describe("reports on two databases", () => {
  it("each get their own numbers, also when they are asked together", async () => {
    const hand = { twin: await byHand(await openSource(twin)), sample: await byHand(builtInData()!) };
    expect(hand.twin).toEqual([["Moon", 7], ["North", 15.5]]);
    const asked = await Promise.all(Array.from({ length: 20 }, (_, i) => rowsOf(i % 2 ? twin : null)));
    asked.forEach((rows, i) => {
      const expected = i % 2 ? hand.twin : hand.sample;
      expect(rows.map((row) => row[0])).toEqual(expected.map((row) => row[0]));
      rows.forEach((row, at) => expect(row[1]).toBeCloseTo(Number(expected[at]![1]), 2));
    });
  });

  it("each get their own fields", async () => {
    expect((await getModel(twin)).tables.map((table) => table.name)).toEqual(["marketing_spend", "regions"]);
    expect((await getModel(null)).tables).toHaveLength(8);
  });

  it("remember their database, which can't be removed while they exist", async () => {
    const [user] = await appDb().insert(users).values({ email: "builder@example.test", name: "Builder", role: "builder" }).returning();
    const person = { ...user!, role: "builder" as const };
    const id = await createReport(person, "On the twin", twin);
    expect(await getReport(person, id)).toMatchObject({ dataSourceId: twin });
    await expect(removeSource(twin, by)).rejects.toThrow("still use this database");
    await deleteReport(person, id);
    await expect(createReport(person, "Nowhere", "00000000-0000-4000-8000-000000000000")).rejects.toThrow("was removed");
  });
});

describe("the connection", () => {
  it("never shows or stores a password as it was typed", async () => {
    const stored = JSON.stringify(await appDb().select().from(dataSources));
    for (const text of [stored, JSON.stringify([await listSources(), await sourceChoices()])]) expect(text).not.toContain(login.password);
    expect(await listSources()).toMatchObject([{ name: "Twin", database: TWIN, reports: 0 }]);
    expect((await listSources())[0]).not.toHaveProperty("password");
  });

  it("is read only, even for a user that could write", async () => {
    const { id, warning } = await addSource({ ...login, ...asAdmin, name: "Too much" }, by);
    expect(warning).toContain("can also change data");
    await expect((await openSource(id)).read("delete from sales.marketing_spend")).rejects.toThrow("read-only");
    await removeSource(id, by);
    await expect(openSource(id)).rejects.toThrow("was removed");
  });

  it.each([
    ["a wrong password", { password: "wrong" }, "refused this user name and password"],
    ["a missing database", { database: "no_such_database" }, 'no database called "no_such_database"'],
    ["a port where nothing listens", { port: 1 }, "Nothing answers at"],
    ["a server that doesn't exist", { host: "nowhere.invalid" }, /no server called|Nothing answers/],
    ["a server without encryption", { tls: "encrypt" }, "doesn't accept encrypted connections"],
    ["a server without a certificate", { tls: "verify" }, "doesn't accept encrypted connections"],
    ["Auralith's own database", { ...asAdmin, database: admin.pathname.slice(1) }, "where Auralith keeps its accounts"],
    ["a database without readable tables", { database: "postgres" }, "can't read any tables"],
    ["a name that is taken", {}, "already is a database with this name"],
  ] as const)("says what is wrong with %s, and saves nothing", async (_name, change, message) => {
    await expect(addSource({ ...login, ...change }, by)).rejects.toThrow(message);
    expect(await listSources()).toHaveLength(1);
  });

  it("refuses an address that holds more than a server's name", () => {
    for (const host of ["a,b", "host:5433", "/var/run", "postgres://x", "a b", ""]) expect(dataSourceSchema.safeParse({ ...login, host }).success, host).toBe(false);
  });

  it("needs the password again before it goes to another server, user or kind of connection", async () => {
    for (const change of [{ host: "other.example.test" }, { port: 1 }, { username: "other" }, { tls: "encrypt" as const }]) {
      await expect(changeSource(twin, { ...login, ...change, password: "" }, by)).rejects.toThrow("Enter the password again");
    }
  });

  it("follows a change at once, with the fields and numbers of the new database", async () => {
    await rowsOf(twin);
    await changeSource(twin, { ...login, name: "Moved", password: "", database: reader.pathname.slice(1) }, by);
    expect((await getModel(twin)).tables).toHaveLength(8);
    expect(await rowsOf(twin)).toEqual(await rowsOf(null));
    await changeSource(twin, { ...login, password: "" }, by);
    expect(await rowsOf(twin)).toEqual([["Moon", 7], ["North", 15.5]]);
  });

  it("finds the server from .env under its other address in Docker", async () => {
    const server = env().APP_SERVER;
    try {
      env().APP_SERVER = { written: "127.0.0.1:1", reached: `${login.host}:${login.port}` };
      const { id } = await addSource({ ...login, name: "Moved server", host: "localhost", port: 1 }, by);
      expect(await rowsOf(id)).toEqual(await rowsOf(twin));
      await removeSource(id, by);
    } finally {
      env().APP_SERVER = server;
    }
  });

  it("says so when the key in .env is another one or missing", async () => {
    const key = env().DATA_SOURCE_KEY;
    try {
      await changeSource(twin, { ...login }, by);
      env().DATA_SOURCE_KEY = "cd".repeat(32);
      await expect(rowsOf(twin)).rejects.toThrow("another key");
      env().DATA_SOURCE_KEY = undefined;
      await expect(addSource({ ...login, name: "New" }, by)).rejects.toThrow("env:create");
    } finally {
      env().DATA_SOURCE_KEY = key;
    }
    expect(await rowsOf(twin)).toHaveLength(2);
  });
});
