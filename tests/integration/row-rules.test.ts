import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections, dataSql } from "@/db";
import { rowRules, tableLinks, users } from "@/db/schema";
import { runQuery } from "@/modules/query/run";
import type { Condition, Dimension, QuerySpec, Value } from "@/modules/reports/definition";
import { sampleMeasures } from "@/modules/reports/sample";
import { addLink, listLinks, removeLink } from "@/modules/sources/links";
import { addRule, changeRule, removeRule, rulesFor } from "@/modules/sources/row-rules";
import { rowRuleSchema, type RowRuleInput } from "@/modules/sources/rules";
import { addSource, openSource, removeSource } from "@/modules/sources/sources";

/** These read the sample databases made by `npm run db:setup`, and compare with SQL written by hand. */

const region = { table: "sales.regions", column: "region" };
const channel = { table: "sales.channels", column: "channel" };
const category = { table: "sales.products", column: "category" };
const measure = (id: string): Value => ({ type: "measure", id });
const spend: Value = { type: "column", table: "sales.marketing_spend", column: "amount", agg: "sum" };
const rows = (table: string): Value => ({ type: "column", table, column: "*", agg: "count" });

const by = { name: "Ada", email: "ada@example.test" };
let kim: { id: string };
let sam: { id: string };
let support = "";

const limit = (rest: Partial<RowRuleInput> = {}) => addRule({ dataSourceId: null, userId: kim.id, ...region, values: ["West"], openTables: [], ...rest }, by);
const ask = async (rest: Partial<QuerySpec>, person = kim, source: string | null = null) =>
  (await runQuery(person, source, { dimensions: [], values: [], filters: [], measures: sampleMeasures, sort: "category", limit: 5000, ...rest })).rows;
const near = (found: unknown[][], hand: Iterable<readonly unknown[]>) => {
  const expected = [...hand];
  expect(found.map((row) => row[0])).toEqual(expected.map((row) => row[0]));
  found.forEach((row, i) => row.slice(1).forEach((value, at) => expect(Number(value)).toBeCloseTo(Number(expected[i]![at + 1]), 2)));
};

beforeAll(async () => {
  [kim, sam] = (await appDb().insert(users).values([
    { email: "kim@example.test", name: "Kim", role: "builder" }, { email: "sam@example.test", name: "Sam", role: "viewer" },
  ]).returning({ id: users.id })) as [{ id: string }, { id: string }];
  const reader = new URL(env().DATA_DATABASE_URL!);
  ({ id: support } = await addSource({
    engine: "postgres", name: "Support", host: reader.hostname, port: Number(reader.port), database: "sample_support", tls: "off",
    username: decodeURIComponent(reader.username), password: decodeURIComponent(reader.password),
  }, by));
});
beforeEach(async () => {
  await appDb().delete(rowRules);
  await appDb().delete(tableLinks);
});
afterAll(closeConnections);

describe("numbers", () => {
  it("only count the allowed rows, in every table of one visual", async () => {
    await limit({ values: ["West", "North"] });
    const hand = await dataSql()`
      with sold as (
        select h.channel, sum(i.quantity * i.unit_price * (1 - i.discount)) as revenue from sales.order_items i
        join sales.orders o on o.id = i.order_id join sales.channels h on h.id = o.channel_id
        join sales.customers c on c.id = o.customer_id join sales.regions r on r.id = c.region_id where r.region in ('West', 'North') group by 1),
      spent as (
        select h.channel, sum(m.amount) as spend from sales.marketing_spend m
        join sales.channels h on h.id = m.channel_id join sales.regions r on r.id = m.region_id where r.region in ('West', 'North') group by 1)
      select channel, revenue::float8, spend::float8 from sold full join spent using (channel) order by 1`.values();
    near(await ask({ dimensions: [channel], values: [measure("revenue"), spend] }), hand);
  });

  it("stay whole for people without a rule, and on other databases", async () => {
    await limit();
    const [hand] = await dataSql()`select count(*)::int as n from sales.orders`;
    expect(Number((await ask({ values: [rows("sales.orders")] }, sam))[0]![0])).toBe(hand!.n);
    const [tickets] = await (await openSource(support)).read("select count(*)::int from support.tickets");
    expect(Number((await ask({ values: [rows("support.tickets")] }, kim, support))[0]![0])).toBe(tickets![0]);
  });

  it("can't be widened by a filter, and lists only show allowed values", async () => {
    await limit();
    expect(await ask({ dimensions: [region] })).toEqual([["West"]]);
    expect(await ask({ dimensions: [region], values: [rows("sales.orders")], filters: [{ field: region, test: { op: "in", values: ["North"] } }] })).toEqual([]);
    expect(await ask({ dimensions: [region], filters: [{ field: region, test: { op: "not_in", values: ["West"] } }] })).toEqual([]);
    const [hand] = await dataSql()`select count(*)::int as n from sales.customers c join sales.regions r on r.id = c.region_id where r.region = 'West'`;
    expect(await ask({ dimensions: [{ table: "sales.customers", column: "id" }] })).toHaveLength(hand!.n);
  });

  it("can't be widened by a group where one match is enough", async () => {
    await limit();
    const filters: Condition[] = [{ any: [{ field: region, test: { op: "in", values: ["North"] } }, { field: channel, test: { op: "in", values: ["Online"] } }] }];
    const [hand] = await dataSql()`
      select count(*)::int as n from sales.orders o join sales.channels h on h.id = o.channel_id
      join sales.customers c on c.id = o.customer_id join sales.regions r on r.id = c.region_id where r.region = 'West' and h.channel = 'Online'`;
    expect(await ask({ dimensions: [region], values: [rows("sales.orders")], filters })).toEqual([["West", hand!.n]]);
  });

  it("find blanks in a group, in either field", async () => {
    const [rating, topic] = [{ table: "support.tickets", column: "rating" }, { table: "support.tickets", column: "priority" }];
    const database = await openSource(support);
    const [[priority]] = (await database.read("select min(priority) from support.tickets")) as [[string]];
    const [hand] = await database.read("select count(*)::int from support.tickets where rating is null or priority = $1", [priority]);
    const [other] = await database.read("select count(*)::int from support.tickets where rating = 1 or priority = $1", [priority]);
    const either = async (value: string | null) => Number((await ask({
      values: [rows("support.tickets")], filters: [{ any: [{ field: rating, test: { op: "in", values: [value] } }, { field: topic, test: { op: "in", values: [priority] } }] }],
    }, sam, support))[0]![0]);
    expect(await either(null)).toBe(hand![0]);
    expect(await either("1")).toBe(other![0]);
    expect(hand![0]).not.toBe(other![0]);
  });

  it("fit all of a person's rules at once", async () => {
    await limit();
    await limit({ ...channel, values: ["Wholesale"], openTables: ["sales.customers", "sales.regions"] });
    const [hand] = await dataSql()`
      select count(*)::int as n from sales.orders o join sales.channels h on h.id = o.channel_id
      join sales.customers c on c.id = o.customer_id join sales.regions r on r.id = c.region_id where r.region = 'West' and h.channel = 'Wholesale'`;
    expect(Number((await ask({ values: [rows("sales.orders")] }))[0]![0])).toBe(hand!.n);
    // Open for one rule, but still limited by the other.
    expect(await ask({ dimensions: [region] })).toEqual([["West"]]);
  });

  it("work for numbers and yes or no too", async () => {
    await limit({ table: "sales.orders", column: "is_returned", values: ["true"] });
    await limit({ table: "sales.order_items", column: "quantity", values: ["1", "2"], openTables: ["sales.orders"] });
    const [hand] = await dataSql()`
      select count(*)::int as n from sales.order_items i join sales.orders o on o.id = i.order_id where o.is_returned and i.quantity in (1, 2)`;
    expect(Number((await ask({ values: [rows("sales.order_items")] }))[0]![0])).toBe(hand!.n);
  });
});

describe("tables a rule can't limit", () => {
  const products: Dimension[] = [category];

  it("are refused on their own, until an administrator opens them", async () => {
    const { id } = await limit();
    await expect(ask({ dimensions: products })).rejects.toThrow("Products can't be limited to that part");
    await expect(ask({ values: [rows("sales.products"), rows("sales.orders")] })).rejects.toThrow("Products can't be limited");
    // Joined to allowed rows they only show what those rows hold.
    const hand = await dataSql()`
      select p.category, count(*)::int from sales.order_items i join sales.products p on p.id = i.product_id
      join sales.orders o on o.id = i.order_id join sales.customers c on c.id = o.customer_id
      join sales.regions r on r.id = c.region_id where r.region = 'West' group by 1 order by 1`.values();
    near(await ask({ dimensions: products, values: [rows("sales.order_items")] }), hand);
    await changeRule(id, { values: ["West"], openTables: ["sales.products", "sales.orders", "sales.nothing"] }, by);
    expect((await rulesFor(kim, null))[0]!.openTables).toEqual(["sales.products"]);
    expect(await ask({ dimensions: products })).toEqual([...(await dataSql()`select distinct category from sales.products order by 1`.values())]);
  });

  it("never open up because a link or a field is gone", async () => {
    const link = { dataSourceId: support, from: "support.tickets", to: "support.departments", columns: [["topic", "topic"]] as [string, string][] };
    await addLink(link, by);
    const { read } = await openSource(support);
    const department = String((await read("select department from support.departments order by 1 limit 1"))[0]![0]);
    await limit({ dataSourceId: support, table: "support.departments", column: "department", values: [department] });
    const tickets = { values: [rows("support.tickets")] };
    const [hand] = await read("select count(*)::int from support.tickets t join support.departments d on d.topic = t.topic where d.department = $1", [department]);
    expect(Number((await ask(tickets, kim, support))[0]![0])).toBe(hand![0]);
    await removeLink((await listLinks(support))[0]!.id, by);
    await expect(ask(tickets, kim, support)).rejects.toThrow("Tickets can't be limited");

    await appDb().insert(rowRules).values({ userId: sam.id, tableKey: region.table, columnName: "gone", values: ["West"], openTables: [] });
    await expect(ask({ values: [rows("sales.orders")] }, sam)).rejects.toThrow("no longer in the database");
    await appDb().update(rowRules).set({ tableKey: "sales.gone" });
    await expect(ask({ values: [rows("sales.orders")] }, sam)).rejects.toThrow("can't be limited");
  });
});

describe("saving", () => {
  it("refuses what can't work", async () => {
    await expect(limit({ column: "nothing" })).rejects.toThrow("The database has no sales.regions.nothing");
    await expect(limit({ table: "sales.calendar", column: "date" })).rejects.toThrow("can't use a date");
    await expect(limit({ userId: support })).rejects.toThrow("no such active account");
    await limit();
    await expect(limit({ values: ["North"] })).rejects.toThrow("Kim already has a rule for this field");
    const valid = (rest: object) => rowRuleSchema.safeParse({ dataSourceId: null, userId: kim.id, ...region, values: ["West"], openTables: [], ...rest }).success;
    expect([valid({}), valid({ values: [null] }), valid({ values: [] }), valid({ dataSourceId: undefined })]).toEqual([true, true, false, false]);
  });

  it("goes with its database, and can be removed once", async () => {
    const { id } = await limit();
    await removeRule(id, by);
    await expect(removeRule(id, by)).rejects.toThrow("already removed");
    await expect(changeRule(id, { values: ["West"], openTables: [] }, by)).rejects.toThrow("already removed");
    await limit({ dataSourceId: support, table: "support.agents", column: "team", values: ["x"] });
    await removeSource(support, by);
    expect(await appDb().select().from(rowRules)).toEqual([]);
  });
});
