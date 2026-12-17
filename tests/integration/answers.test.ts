import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections } from "@/db";
import { rowRules, users } from "@/db/schema";
import { runQuery } from "@/modules/query/run";
import type { QuerySpec } from "@/modules/reports/definition";
import { addLink } from "@/modules/sources/links";
import { addRule } from "@/modules/sources/row-rules";
import { dataSourceChangeSchema, type DataSourceInput } from "@/modules/sources/rules";
import { addSource, changeSource, listSources, openSource, removeSource } from "@/modules/sources/sources";

import { testDatabaseUrl } from "../database";

/** A database whose data changes while its answers are kept. */
const KEPT = "auralith_answers_test";
const by = { name: "Ada", email: "ada@example.test" };
const reader = new URL(env().DATA_DATABASE_URL!);
const server = testDatabaseUrl(env().APP_DATABASE_URL, "postgres");
const login: DataSourceInput = {
  engine: "postgres", name: "Kept", host: reader.hostname, port: Number(reader.port), database: KEPT, tls: "off",
  username: decodeURIComponent(reader.username), password: decodeURIComponent(reader.password),
};

let data: postgres.Sql;
let source: string;
let kim: { id: string };
let sam: { id: string };

const onServer = async (text: string) => {
  const sql = postgres(server, { max: 1, onnotice: () => {} });
  await sql.unsafe(text).finally(() => sql.end());
};

const byCity: QuerySpec = {
  dimensions: [{ table: "shop.sales", column: "city" }], values: [{ type: "column", table: "shop.sales", column: "amount", agg: "sum" }],
  filters: [], measures: [], sort: "category", limit: 100,
};
const byZone: QuerySpec = { ...byCity, dimensions: [{ table: "shop.cities", column: "zone" }] };
const numbers = (rows: unknown[][]) => rows.map(([name, amount]) => [name, Number(amount)]);
const ask = async (person = kim, maxAge?: number, spec = byCity) => numbers((await runQuery(person, source, spec, maxAge)).rows);
const byHand = async (where = "true") => numbers([...(await data.unsafe(`select city, sum(amount) from shop.sales where ${where} group by 1 order by 1`).values())]);
const later = (minutes: number) => {
  const now = Date.now() + minutes * 60_000;
  vi.spyOn(Date, "now").mockReturnValue(now);
};

beforeAll(async () => {
  await onServer(`drop database if exists ${KEPT} with (force)`);
  await onServer(`create database ${KEPT}`);
  data = postgres(testDatabaseUrl(server, KEPT), { max: 1, onnotice: () => {} });
  [kim, sam] = (await appDb().insert(users).values([
    { email: "kim@example.test", name: "Kim", role: "builder" }, { email: "sam@example.test", name: "Sam", role: "builder" },
  ]).returning({ id: users.id })) as [{ id: string }, { id: string }];
});
beforeEach(async () => {
  await data.unsafe(`
    drop schema if exists shop cascade;
    create schema shop;
    create table shop.sales (id int primary key, city text, amount numeric not null);
    create table shop.cities (city text, zone text);
    insert into shop.sales values (1, 'Oslo', 10), (2, 'Oslo', 5.5), (3, 'Rome', 7);
    insert into shop.cities values ('Oslo', 'North'), ('Rome', 'South');
    grant usage on schema shop to ${login.username};
    grant select on all tables in schema shop to ${login.username};`);
  source = (await addSource(login, by)).id;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await appDb().delete(rowRules);
  await removeSource(source, by);
});
afterAll(async () => {
  await closeConnections();
  await data.end();
  await onServer(`drop database if exists ${KEPT} with (force)`);
});

describe("a kept answer", () => {
  it("is given for five minutes, with the time it was read, and then read again", async () => {
    const first = await runQuery(kim, source, byCity);
    const before = await byHand();
    expect(numbers(first.rows)).toEqual(before);
    expect(Math.abs(Date.now() - Date.parse(first.readAt))).toBeLessThan(10_000);

    await data`insert into shop.sales values (4, 'Rome', 100)`;
    later(4.9);
    const second = await runQuery(sam, source, byCity);
    expect(numbers(second.rows)).toEqual(before);
    expect(second.readAt).toBe(first.readAt);
    later(0.2);
    const third = await runQuery(kim, source, byCity);
    expect(numbers(third.rows)).toEqual(await byHand());
    expect(third.readAt > first.readAt).toBe(true);
  });

  it("is too old after a refresh, and the new one replaces it for everyone", async () => {
    await ask();
    await data`insert into shop.sales values (4, 'Rome', 100)`;
    later(1);
    expect(await ask(kim, 2 * 60_000)).not.toEqual(await byHand());
    expect(await ask(kim, 30_000)).toEqual(await byHand());
    expect(await ask(sam)).toEqual(await byHand());
  });

  it("never goes to a question with another value, sort or limit", async () => {
    const oslo: QuerySpec = { ...byCity, filters: [{ field: byCity.dimensions[0]!, test: { op: "in", values: ["Oslo"] } }] };
    const rome: QuerySpec = { ...byCity, filters: [{ field: byCity.dimensions[0]!, test: { op: "in", values: ["Rome"] } }] };
    expect(await ask(kim, undefined, oslo)).toEqual(await byHand("city = 'Oslo'"));
    expect(await ask(kim, undefined, rome)).toEqual(await byHand("city = 'Rome'"));
    expect(await ask()).toEqual(await byHand());
    expect(await ask(kim, undefined, { ...byCity, sort: "value_asc" })).toEqual((await byHand()).reverse());
    const cut = await runQuery(kim, source, { ...byCity, limit: 1 });
    expect([cut.rows.length, cut.truncated]).toEqual([1, true]);
  });

  it("never goes to someone who may see other rows, also when a rule is new", async () => {
    expect(await ask(kim)).toEqual(await byHand());
    await addRule({ dataSourceId: source, userId: sam.id, table: "shop.sales", column: "city", values: ["Rome"], openTables: [] }, by);
    expect(await ask(sam)).toEqual(await byHand("city = 'Rome'"));
    expect(await ask(kim)).toEqual(await byHand());
    await addRule({ dataSourceId: source, userId: kim.id, table: "shop.sales", column: "city", values: ["Oslo"], openTables: [] }, by);
    expect(await ask(kim)).toEqual(await byHand("city = 'Oslo'"));
  });

  it("was checked with its link, and a new one is checked again", async () => {
    await addLink({ dataSourceId: source, from: "shop.sales", to: "shop.cities", columns: [["city", "city"]] }, by);
    expect(await ask(kim, undefined, byZone)).toEqual([["North", 15.5], ["South", 7]]);
    await data`insert into shop.cities values ('Rome', 'Center')`;
    expect(await ask(kim, undefined, byZone)).toEqual([["North", 15.5], ["South", 7]]);
    later(1);
    await expect(ask(kim, 0, byZone)).rejects.toThrow("count twice");
    // The problem isn't kept, and neither is the answer from before it.
    await data`delete from shop.cities where zone = 'South'`;
    expect(await ask(kim, undefined, byZone)).toEqual([["Center", 7], ["North", 15.5]]);
  });

  it("is dropped when the database's settings change", async () => {
    await ask();
    await data`insert into shop.sales values (4, 'Rome', 100)`;
    await changeSource(source, { ...login, name: "Kept too", password: "" }, by);
    expect(await ask()).toEqual(await byHand());
  });
});

it("people who ask the same at once share one query", async () => {
  const database = await openSource(source);
  const read = vi.spyOn(database, "read");
  const all = await Promise.all(Array.from({ length: 10 }, (_, i) => ask(i % 2 ? kim : sam)));
  for (const rows of all) expect(rows).toEqual(await byHand());
  expect(read).toHaveBeenCalledTimes(1);
});

it("nothing is kept when that is turned off, and a change without the setting leaves it as it was", async () => {
  await changeSource(source, { ...login, password: "", keepMinutes: 0 }, by);
  await ask();
  await data`insert into shop.sales values (4, 'Rome', 100)`;
  expect(await ask()).toEqual(await byHand());
  await changeSource(source, { ...login, password: "" }, by);
  expect((await listSources()).find((item) => item.id === source)!.keepMinutes).toBe(0);
  for (const keepMinutes of ["-1", "1.5", "1441", "soon"]) expect(dataSourceChangeSchema.safeParse({ ...login, keepMinutes }).success, keepMinutes).toBe(false);
});
