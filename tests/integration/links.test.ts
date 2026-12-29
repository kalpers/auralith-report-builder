import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections } from "@/db";
import { tableLinks } from "@/db/schema";
import { getModel, runQuery } from "@/modules/query/run";
import type { Dimension, QuerySpec, Value } from "@/modules/reports/definition";
import { addLink, listLinks, removeLink } from "@/modules/sources/links";
import { tableLinkSchema } from "@/modules/sources/rules";
import { addSource, removeSource } from "@/modules/sources/sources";

import { testDatabaseUrl } from "../database";

/** Someone without row rules. */
const anyone = { id: randomUUID() };
const by = { name: "Ada", email: "ada@example.test" };

/** A shop without foreign keys, except from sales to stores. */
const SHOP = "auralith_links_test";
const reader = new URL(env().DATA_DATABASE_URL!);
const login = { username: decodeURIComponent(reader.username), password: decodeURIComponent(reader.password) };
const server = testDatabaseUrl(env().APP_DATABASE_URL, "postgres");

let shop: postgres.Sql;
let source = "";

const onServer = async (text: string) => {
  const sql = postgres(server, { max: 1, onnotice: () => {} });
  await sql.unsafe(text).finally(() => sql.end());
};

beforeAll(async () => {
  await onServer(`drop database if exists ${SHOP} with (force)`);
  await onServer(`create database ${SHOP}`);
  shop = postgres(testDatabaseUrl(server, SHOP), { max: 1, onnotice: () => {} });
});

beforeEach(async () => {
  if (source) await removeSource(source, by);
  await shop.unsafe(`
    drop schema if exists shop cascade;
    create schema shop;
    create table shop.stores (id int primary key, city text, zone_code text);
    create table shop.items (company int, code varchar(20), kind text, maker_id numeric);
    create table shop.makers (id bigint, maker text, zone_code text);
    create table shop.zones (code text, zone text);
    create table shop.sales (id int, store_id int references shop.stores, company int, item text, amount numeric, sold_at timestamp, char_code char(4));
    create table shop.days (day date primary key);
    create view shop.kinds as select distinct kind, upper(kind) as title from shop.items;
    insert into shop.stores values (1, 'Oslo', 'N'), (2, 'Rome', 'S'), (3, 'Bergen', 'N');
    insert into shop.zones values ('N', 'North'), ('S', 'South'), (null, 'Nowhere'), (null, 'Elsewhere');
    insert into shop.makers values (1, 'Ada', 'S'), (2, 'Bo', 'N');
    insert into shop.items values (1, 'a', 'chair', 1), (1, 'b', 'desk', 2), (2, 'a', 'lamp', 1), (2, 'c', 'desk', null);
    insert into shop.sales values
      (1, 1, 1, 'a', 10, now(), 'a'), (2, 1, 1, 'b', 20, now(), 'b'), (3, 2, 2, 'a', 40, now(), 'a'),
      (4, 3, 2, 'c', 80, now(), 'c'), (5, 2, 1, 'gone', 160, now(), null), (6, null, null, null, 320, now(), null);
    grant usage on schema shop to ${login.username};
    grant select on all tables in schema shop to ${login.username};`);
  source = (await addSource({ ...login, engine: "postgres", name: "Shop", host: reader.hostname, port: Number(reader.port), database: SHOP, tls: "off", keepMinutes: 0 }, by)).id;
});

afterAll(async () => {
  await closeConnections();
  await shop.end();
  await onServer(`drop database if exists ${SHOP} with (force)`);
});

const link = (from: string, to: string, ...rest: ([string, string] | "ignore empty")[]) =>
  addLink({ dataSourceId: source, from: `shop.${from}`, to: `shop.${to}`, columns: rest.filter((item) => item !== "ignore empty"), ignoreEmpty: rest.includes("ignore empty") }, by);
const toItems = () => link("sales", "items", ["company", "company"], ["item", "code"]);
const field = (table: string, column: string): Dimension => ({ table: `shop.${table}`, column });
const amount: Value = { type: "column", table: "shop.sales", column: "amount", agg: "sum" };
const ask = (dimensions: Dimension[], rest: Partial<QuerySpec> = {}) =>
  runQuery(anyone, source, { dimensions, values: [amount], filters: [], measures: [], sort: "category", limit: 100, ...rest });
const numbers = async (dimensions: Dimension[]) => (await ask(dimensions)).rows.map((row) => [row[0], Number(row.at(-1))]);
const byHand = async (text: string) => [...(await shop.unsafe(text).values())].map((row) => [row[0], Number(row[1])]);

describe("totals through a link", () => {
  it("match SQL written by hand, and rows without a match stay in", async () => {
    await expect(ask([field("items", "kind")])).rejects.toThrow("no link leads");
    expect(await toItems()).toEqual({ total: 6, matched: 4 });
    const hand = await byHand(`
      select (select kind from shop.items i where i.company = s.company and i.code = s.item) as kind, sum(amount)::float8
      from shop.sales s group by 1 order by 1 nulls last`);
    expect(hand).toEqual([["chair", 10], ["desk", 100], ["lamp", 40], [null, 480]]);
    expect(await numbers([field("items", "kind")])).toEqual(hand);
  });

  it("follow several links and foreign keys, one after the other", async () => {
    await toItems();
    await link("items", "makers", ["maker_id", "id"]);
    const makers = await byHand(`
      select (select maker from shop.makers m where m.id = (select maker_id from shop.items i where i.company = s.company and i.code = s.item)) as maker,
             sum(amount)::float8
      from shop.sales s group by 1 order by 1 nulls last`);
    expect(makers).toEqual([["Ada", 50], ["Bo", 20], [null, 560]]);
    expect(await numbers([field("makers", "maker")])).toEqual(makers);
    // Blanks never match, so two zones without a code are fine.
    await link("stores", "zones", ["zone_code", "code"]);
    const zones = await byHand(`
      select (select zone from shop.zones z where z.code = (select zone_code from shop.stores t where t.id = s.store_id)) as zone, sum(amount)::float8
      from shop.sales s group by 1 order by 1 nulls last`);
    expect(zones).toEqual([["North", 110], ["South", 200], [null, 320]]);
    expect(await numbers([field("zones", "zone")])).toEqual(zones);
  });

  it("reach a filter that had no way to apply", async () => {
    const filters: QuerySpec["filters"] = [{ field: field("items", "kind"), test: { op: "in", values: ["desk"] } }];
    expect((await ask([], { filters })).skippedFilters).toEqual(["Items: Kind"]);
    await toItems();
    const { rows, skippedFilters } = await ask([], { filters });
    expect([Number(rows[0]![0]), skippedFilters]).toEqual([100, []]);
  });

  it("leave out empty text when asked, on both sides, as in SQL written by hand", async () => {
    await shop.unsafe(`
      insert into shop.items values (1, '', 'lost', 1), (1, '', 'found', 1), (1, '  ', 'spaces', 2), (2, '', 'once', 2);
      insert into shop.sales values (8, 1, 1, '', 640, now(), null), (9, 1, 2, '', 1280, now(), null), (10, 1, 1, '  ', 2560, now(), null)`);
    await expect(toItems()).rejects.toThrow('Several rows of shop.items have an empty code, so totals would count twice. Choose "Ignore empty text"');
    const pairs: [string, string][] = [["company", "company"], ["item", "code"]];
    expect(await link("sales", "items", ...pairs, "ignore empty")).toEqual({ total: 9, matched: 4 });
    const hand = await byHand(`
      select (select kind from shop.items i where i.company = s.company and i.code = s.item and trim(i.code) <> '') as kind, sum(amount)::float8
      from shop.sales s group by 1 order by 1 nulls last`);
    expect(hand).toEqual([["chair", 10], ["desk", 100], ["lamp", 40], [null, 4960]]);
    expect(await numbers([field("items", "kind")])).toEqual(hand);
    // Empty text matches nothing, so a filter can't find it either, and the total stays whole.
    const once = await ask([], { filters: [{ field: field("items", "kind"), test: { op: "in", values: ["once", "spaces"] } }] });
    expect(once.rows).toEqual([[null]]);
    expect(Number((await ask([])).rows[0]![0])).toBe(5110);
    // Other values are still checked.
    await shop`insert into shop.items values (1, 'a', 'stool', 1)`;
    await expect(ask([field("items", "kind")])).rejects.toThrow("count twice");
  });

  it("match empty text that occurs once, unless asked not to, also when the database keeps it unique", async () => {
    await shop.unsafe("insert into shop.zones values ('', 'Empty'); update shop.stores set zone_code = '' where id = 2; create unique index one on shop.zones (code)");
    await link("stores", "zones", ["zone_code", "code"]);
    expect(await numbers([field("zones", "zone")])).toEqual([["Empty", 200], ["North", 110], [null, 320]]);
    await removeLink((await listLinks(source))[0]!.id, by);
    await link("stores", "zones", ["zone_code", "code"], "ignore empty");
    expect((await getModel(source, true)).relationships.find((edge) => edge.link)!.link).toMatchObject({ unique: true, ignoreEmpty: true });
    expect(await numbers([field("zones", "zone")])).toEqual([["North", 110], [null, 520]]);
  });

  it("change nothing for columns that aren't text", async () => {
    await toItems();
    await link("items", "makers", ["maker_id", "id"], "ignore empty");
    expect(await numbers([field("makers", "maker")])).toEqual([["Ada", 50], ["Bo", 20], [null, 560]]);
  });

  it("work for views", async () => {
    await toItems();
    await link("items", "kinds", ["kind", "kind"]);
    expect(await numbers([field("kinds", "title")])).toEqual([["CHAIR", 10], ["DESK", 100], ["LAMP", 40], [null, 480]]);
  });
});

describe("when the data changes", () => {
  it("a value that starts to repeat gives a message, never a wrong number", async () => {
    await toItems();
    await shop`insert into shop.items values (1, 'a', 'stool', 1)`;
    await expect(ask([field("items", "kind")])).rejects.toThrow("several rows of Items have the same Company and Code, so totals would count twice");
    await expect(ask([], { filters: [{ field: field("items", "kind"), test: { op: "in", values: ["chair"] } }] })).rejects.toThrow("count twice");
    // Visuals that don't use the link go on.
    expect(Number((await ask([])).rows[0]![0])).toBe(630);
    await shop`delete from shop.items where kind = 'stool'`;
    expect(await numbers([field("items", "kind")])).toHaveLength(4);
  });

  it("the check is only left out when the database itself keeps the values unique", async () => {
    await toItems();
    const sure = async () => (await getModel(source, true)).relationships.find((edge) => edge.link)!.link!.unique;
    expect(await sure()).toBe(false);
    const indexes: [string, boolean][] = [
      ["(company, code) where company = 1", false], ["(company, code, kind)", false], ["(lower(code), company)", false],
      ["(code, company)", true], ["(company, code) include (kind)", true],
    ];
    for (const [index, expected] of indexes) {
      await shop.unsafe(`create unique index one on shop.items ${index}`);
      expect(await sure(), index).toBe(expected);
      expect(await numbers([field("items", "kind")])).toHaveLength(4);
      await shop`drop index shop.one`;
    }
    await shop`alter table shop.items add constraint later unique (company, code) deferrable`;
    expect(await sure()).toBe(false);
  });

  it("a link to a column that is gone or has another type is left out", async () => {
    await toItems();
    await shop`alter table shop.sales alter column company type text`;
    expect((await getModel(source, true)).relationships.filter((edge) => edge.link)).toEqual([]);
    await expect(ask([field("items", "kind")])).rejects.toThrow("no link leads");
    expect(await listLinks(source)).toHaveLength(1);
  });
});

describe("a new link", () => {
  it("never changes how tables are already joined", async () => {
    await link("stores", "zones", ["zone_code", "code"]);
    const split = () => ask([field("zones", "zone")]);
    const list = () => ask([field("items", "kind"), field("zones", "zone")], { values: [] });
    await toItems();
    const before = [(await split()).sql, (await list()).sql];
    // Now items leads to zones as well, through its maker.
    await link("items", "makers", ["maker_id", "id"]);
    await link("makers", "zones", ["zone_code", "code"]);
    expect([(await split()).sql, (await list()).sql]).toEqual(before);
  });

  it.each([
    ["towards the side with many rows", "items", "sales", [["code", "item"]], "Several rows of shop.sales have the same item"],
    ["on too few columns", "sales", "items", [["item", "code"]], "Several rows of shop.items have the same code"],
    ["to itself", "sales", "sales", [["id", "id"]], "can't be linked to itself"],
    ["where a foreign key already leads", "sales", "stores", [["store_id", "id"]], "already leads to shop.stores"],
    ["between a number and a text", "sales", "zones", [["id", "code"]], "different kinds of values (int4 and text)"],
    ["between a time and a day", "sales", "days", [["sold_at", "day"]], "different kinds of values (timestamp and date)"],
    ["between texts that treat spaces differently", "sales", "items", [["char_code", "code"]], "different kinds of values (bpchar and varchar)"],
    ["to a column that doesn't exist", "sales", "items", [['code" or true --', "code"]], "that can be read"],
    ["to a table that doesn't exist", "sales", "nothing", [["id", "id"]], "that can be read"],
  ] as [string, string, string, [string, string][], string][])("is refused %s", async (_name, from, to, columns, message) => {
    // The first one needs a value that repeats.
    await shop`insert into shop.sales (id, item) values (7, 'a')`;
    await expect(link(from, to, ...columns)).rejects.toThrow(message);
    expect(await listLinks(source)).toEqual([]);
  });

  it("belongs to one database, and goes with it", async () => {
    await toItems();
    expect(await listLinks(null)).toEqual([]);
    expect((await getModel(null)).relationships.some((edge) => edge.link)).toBe(false);
    const [saved] = await listLinks(source);
    await removeLink(saved!.id, by);
    await expect(removeLink(saved!.id, by)).rejects.toThrow("already removed");
    await expect(ask([field("items", "kind")])).rejects.toThrow("no link leads");
    await toItems();
    await removeSource(source, by);
    source = "";
    expect(await appDb().select().from(tableLinks)).toEqual([]);
  });

  it("needs tables and columns", () => {
    const input = { dataSourceId: null, from: "a.b", to: "a.c", columns: [["x", "y"]] };
    expect(tableLinkSchema.safeParse(input).success).toBe(true);
    for (const change of [{ columns: [] }, { columns: [["x", ""]] }, { from: "" }, { dataSourceId: undefined }]) {
      expect(tableLinkSchema.safeParse({ ...input, ...change }).success).toBe(false);
    }
  });
});
