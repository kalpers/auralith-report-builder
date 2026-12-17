import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections, dataSql } from "@/db";
import { asSqlServerAdmin, freshSqlServerDatabase, loadSqlServerSample } from "@/db/sample-sql-server";
import { users } from "@/db/schema";
import { describeError, isUnreachable } from "@/http/error-log";
import { explain } from "@/modules/query/explain";
import { getModel, runQuery, type Cell } from "@/modules/query/run";
import { GRAINS, type Dimension, type Filter, type Measure, type QuerySpec, type Value } from "@/modules/reports/definition";
import { sampleMeasures } from "@/modules/reports/sample";
import { addLink, removeLink, listLinks } from "@/modules/sources/links";
import { addRule } from "@/modules/sources/row-rules";
import type { DataSourceInput } from "@/modules/sources/rules";
import { addSource, changeSource, listSources, openSource, removeSource } from "@/modules/sources/sources";

/** These need `npm run sqlserver:up`. They make their own databases there, so they don't touch the sample. */

const SALES = "auralith_sales_test";
const ODD = "auralith_odd_test";
const password = env().SQLSERVER_PASSWORD;
if (!password) throw new Error('These tests need SQL Server. Run "npm run env:create" and "npm run sqlserver:up".');
const admin = { host: "127.0.0.1", port: 5436, password };
const reader = { username: "auralith_test_reader", password: "only-for-the-tests" };
const login = (database: string, name = database): DataSourceInput => ({ engine: "sqlserver", name, host: admin.host, port: admin.port, database, ...reader, tls: "encrypt" });
const anyone: { id: string } = { id: randomUUID() };
const by = { name: "Ada", email: "ada@example.test" };
const onServer = (database: string, sql: string) => asSqlServerAdmin(admin, database, (pool) => pool.batch(sql));

let sales = "";
let odd = "";

beforeAll(async () => {
  // Both databases must hold the same days, also when the PostgreSQL sample was made in another month.
  const [{ next }] = (await dataSql()`select to_char(max(date) + 1, 'YYYY-MM-DD') as next from sales.calendar`) as unknown as [{ next: string }];
  await freshSqlServerDatabase(admin, SALES, reader);
  await loadSqlServerSample(admin, SALES, new Date(`${next}T00:00:00Z`));
  await freshSqlServerDatabase(admin, ODD, reader);
  for (const sql of [
    "create schema odd",
    `create table odd.numbers (
      id int primary key, big int, tiny tinyint, cash money, price decimal(18, 4), rate decimal(9, 8), wide decimal(38, 18), approx float, short real, huge bigint)`,
    `insert into odd.numbers values
      (1, 2000000000, 1, 922337203.1234, 10.1234, 0.00000012, 0.000000120000000001, 0.1, 1.5, 9007199254740993),
      (2, 2000000000, 3, 0.0001, 99999999999999.9999, 0.5, 1000000, 0.30000000000000004, 2.5, 9007199254740992),
      (3, null, null, null, null, null, null, null, null, null)`,
    "create table odd.[na]]me] (id int primary key, [co\"l] nvarchar(20), [from] nvarchar(20) collate Latin1_General_CS_AS)",
    "insert into odd.[na]]me] values (1, N'x[1]%', 'West'), (2, N'x1', 'west'), (3, N'日本', 'west '), (4, null, null)",
    "create table odd.words (id int primary key, word varchar(20), padded char(6), flag bit, day datetime2, zoned datetimeoffset, code uniqueidentifier, raw varbinary(8), amount decimal(10, 2))",
    `insert into odd.words values
      (1, 'West', 'ab', 1, '2026-01-04T23:59:59.9999999', '2026-01-05T01:00:00+02:00', '6F9619FF-8B86-D011-B42D-00C04FC964FF', 0x01, 1),
      (2, 'west', 'ab', 0, '2026-01-05', '2026-01-05T01:00:00+00:00', '6F9619FF-8B86-D011-B42D-00C04FC964FF', 0x0100, 2),
      (3, 'WEST ', 'c', null, '1899-12-31', null, null, 0x02, 4),
      (4, null, null, 1, null, null, null, null, 8)`,
    "create table odd.places (place varchar(20), wide_place nvarchar(20), binary_place varchar(20) collate Latin1_General_BIN2, zone varchar(20))",
    "insert into odd.places values ('west', N'west', 'west', 'Z1'), ('east', N'east', 'east', 'Z2'), (null, null, null, 'none'), (null, null, null, 'none')",
    "create table odd.secret (id int primary key, hidden int, shown int)",
  ]) await onServer(ODD, sql);
  await onServer(ODD, `deny select on odd.secret (hidden) to ${reader.username}`);
  sales = (await addSource(login(SALES), by)).id;
  odd = (await addSource(login(ODD), by)).id;
});
afterAll(closeConnections);

const ask = async (source: string | null, rest: Partial<QuerySpec>, person = anyone) =>
  runQuery(person, source, { dimensions: [], values: [], filters: [], measures: sampleMeasures, sort: "category", limit: 5000, ...rest });
const field = (key: string, grain?: Dimension["grain"]): Dimension => {
  const [schema, table, column] = key.split(".");
  return { table: `${schema}.${table}`, column: column!, ...(grain && { grain }) };
};
const measure = (id: string): Value => ({ type: "measure", id });
const of = (key: string, agg: Extract<Value, { type: "column" }>["agg"]): Value => ({ type: "column", ...(({ table, column }) => ({ table, column }))(field(key)), agg });
const region = field("sales.regions.region");
const month = field("sales.calendar.date", "month");

/** The same rows, with numbers that agree to 12 digits. */
function expectSame(mine: Cell[][], theirs: Cell[][], about: string) {
  expect(mine.length, about).toBe(theirs.length);
  mine.forEach((row, i) => row.forEach((cell, j) => {
    const other = theirs[i]![j]!;
    if (typeof cell !== "number" || typeof other !== "number") expect(cell, about).toBe(other);
    else expect(Math.abs(cell - other), `${about}: ${cell} and ${other}`).toBeLessThanOrEqual(1e-12 * Math.max(Math.abs(cell), Math.abs(other)));
  }));
}

describe("the same data in both databases", () => {
  const dimensions: [string, Dimension[]][] = [
    ["nothing", []], ["region", [region]], ["product", [field("sales.products.product")]], ["returned", [field("sales.orders.is_returned")]],
    ["quantity", [field("sales.order_items.quantity")]], ["discount", [field("sales.order_items.discount")]],
    ["region and month", [region, month]], ["channel, region and weekday", [field("sales.channels.channel"), region, field("sales.calendar.date", "weekday")]],
    ...GRAINS.map((grain): [string, Dimension[]] => [grain, [field("sales.calendar.date", grain)]]),
  ];
  const measures: Measure[] = [
    ...sampleMeasures,
    { id: "odd", name: "Odd", format: "number", formula: "-[Revenue] + 2 * (COUNT(order_items) - SUM(-order_items.quantity / 3)) / 0.5 - 0.0001" },
  ];
  const ids = ["revenue", "cost", "margin", "orders", "aov", "odd"];
  const aggregations = (["sum", "avg", "min", "max", "count", "count_distinct"] as const).map((agg) => of("sales.order_items.unit_price", agg));

  it.each(dimensions)("gives the same fields by %s", async (name, split) => {
    const questions: Partial<QuerySpec>[] = [
      { values: ids.map(measure), measures }, { values: aggregations }, { values: [measure("revenue")], sort: "value_desc", limit: 7 }, ...(split.length ? [{}] : []),
    ];
    for (const question of questions) {
      const [mine, theirs] = await Promise.all([sales, null].map((source) => ask(source, { dimensions: split, ...question })));
      expectSame(mine!.rows, theirs!.rows, `${name} ${JSON.stringify(question.values?.length)}`);
      expect(mine!.truncated).toBe(theirs!.truncated);
    }
  });

  it("gives the same when totals come from two tables", async () => {
    for (const split of [[], [region], [month], [region, month], [field("sales.channels.channel"), region]]) {
      const values = ["revenue", "spend", "return"].map(measure);
      const [mine, theirs] = await Promise.all([sales, null].map((source) => ask(source, { dimensions: split, values })));
      expectSame(mine!.rows, theirs!.rows, JSON.stringify(split));
    }
  });

  it("gives the same under every kind of filter", async () => {
    const day = field("sales.calendar.date");
    const filters: Filter[] = [
      { field: region, test: { op: "in", values: ["West", "North"] } }, { field: region, test: { op: "not_in", values: ["West", null] } },
      { field: region, test: { op: "in", values: [] } }, { field: region, test: { op: "not_in", values: [] } }, { field: region, test: { op: "in", values: [null] } },
      { field: field("sales.customers.customer"), test: { op: "contains", text: "wOR" } }, { field: field("sales.customers.customer"), test: { op: "contains", text: "_%[" } },
      { field: field("sales.orders.is_returned"), test: { op: "in", values: ["true"] } }, { field: field("sales.order_items.quantity"), test: { op: "in", values: ["3"] } },
      { field: field("sales.order_items.discount"), test: { op: "in", values: ["0.10"] } }, { field: field("sales.order_items.discount"), test: { op: "range", min: "0.1", max: "0.1500" } },
      { field: day, test: { op: "range", min: "2026-01-30", max: "2026-02-02" } }, { field: field("sales.calendar.date", "weekday"), test: { op: "in", values: ["7"] } },
      { field: month, test: { op: "in", values: ["2026-03-01"] } },
    ];
    for (const filter of filters) {
      const [mine, theirs] = await Promise.all([sales, null].map((source) => ask(source, { dimensions: [region], values: [measure("revenue"), measure("orders")], filters: [filter] })));
      expectSame(mine!.rows, theirs!.rows, JSON.stringify(filter));
    }
  });

  it("finds the same tables, types, keys and links, and explains a change in the same way", async () => {
    const [mine, theirs] = await Promise.all([getModel(sales), getModel(null)]);
    const plain = ({ tables }: typeof mine) => tables.map((table) => ({ ...table, columns: table.columns.map((column) => ({ ...column, storage: undefined })) }));
    expect(plain(mine)).toEqual(plain(theirs));
    const links = ({ relationships }: typeof mine) => relationships.map((edge) => JSON.stringify(edge)).sort();
    expect(links(mine)).toEqual(links(theirs));
    const period = String((await ask(null, { dimensions: [month] })).rows.at(-1)![0]);
    const [here, there] = await Promise.all([sales, null].map((source) => explain(anyone, source, { value: measure("revenue"), field: month, period, filters: [], measures: sampleMeasures })));
    expect(here!.drivers.map((driver) => driver.field)).toEqual(there!.drivers.map((driver) => driver.field));
    expect(here!.current).toBeCloseTo(there!.current, 4);
  });
});

describe("SQL Server's own numbers", () => {
  it("match SQL written by hand", async () => {
    const hand = await (await openSource(sales)).read(`
      select r.region,
        (select cast(sum(i.quantity * i.unit_price * (1 - i.discount)) as float) from sales.order_items i
         join sales.orders o on o.id = i.order_id join sales.customers c on c.id = o.customer_id where c.region_id = r.id),
        (select cast(sum(s.amount) as float) from sales.marketing_spend s where s.region_id = r.id)
      from sales.regions r order by r.region`);
    expect(hand).toHaveLength(4);
    expectSame((await ask(sales, { dimensions: [region], values: [measure("revenue"), measure("spend")] })).rows, hand as Cell[][], "by hand");
  });

  const total = async (formula: string, rest: Partial<QuerySpec> = {}) =>
    (await ask(odd, { values: [measure("m")], measures: [{ id: "m", name: "M", formula, format: "number" }], ...rest })).rows[0]![0];

  it.each([
    ["a sum larger than an int", "SUM(numbers.big)", 4_000_000_000],
    ["an int times an int", "SUM(numbers.big * numbers.big)", 8e18],
    ["an average of whole numbers", "AVG(numbers.tiny) + AVG(numbers.big) * 0", 2],
    ["the average of 1 and 3 and 2 halves", "AVG(numbers.tiny / 2)", 1],
    ["a tinyint below zero", "SUM(numbers.tiny - 3)", -2],
    ["whole numbers divided", "SUM(numbers.tiny) / 3", 4 / 3],
    ["money with all its decimals", "SUM(numbers.cash)", 922337203.1235],
    ["money times a small rate", "SUM(numbers.cash * numbers.rate)", 922337203.1234 * 0.00000012 + 0.0001 * 0.5],
    ["a small difference between totals", "SUM(numbers.tiny) - SUM(numbers.rate)", 4 - 0.50000012],
    ["totals with 0 and 8 decimals", "MIN(numbers.tiny) - MIN(numbers.rate)", 1 - 0.00000012],
    ["a column that is too fine for a decimal", "SUM(numbers.wide * numbers.wide) - 1000000000000", 0],
    ["a tiny product of wide columns", "MIN(numbers.wide * numbers.rate)", 0.000000120000000001 * 0.00000012],
    ["a total times a tiny number", "SUM(numbers.tiny) * 0.0000000000012", 4 * 0.0000000000012],
    ["equal totals divided by their difference", "SUM(numbers.tiny) / (SUM(numbers.price) - SUM(numbers.price))", null],
    ["a float", "SUM(numbers.approx)", 0.1 + 0.30000000000000004],
  ])("are right for %s", async (_name, formula, expected) => {
    const answer = await total(formula);
    if (expected === null) expect(answer).toBeNull();
    else expect(Math.abs(Number(answer) - expected)).toBeLessThanOrEqual(Math.abs(expected) * 1e-12);
  });

  it("keep numbers apart that are almost equal, and each works as a filter", async () => {
    for (const name of ["approx", "huge", "price", "cash", "rate", "short", "wide"]) {
      const dimension = field(`odd.numbers.${name}`);
      const { rows } = await ask(odd, { dimensions: [dimension], values: [of("odd.numbers.*", "count")] });
      expect(rows.map((row) => row[1]), name).toEqual([1, 1, 1]);
      expect(rows.at(-1)![0], name).toBeNull();
      const values = [rows[0]![0] as string];
      expect((await ask(odd, { values: [of("odd.numbers.*", "count")], filters: [{ field: dimension, test: { op: "in", values } }] })).rows, name).toEqual([[1]]);
    }
  });
});

describe("text and dates", () => {
  const amount = of("odd.words.amount", "sum");
  const word = field("odd.words.word");

  it("counts texts as one where the database does, under one name", async () => {
    expect((await ask(odd, { dimensions: [word], values: [amount] })).rows.map((row) => row[1])).toEqual([7, 8]);
    const { rows } = await ask(odd, { dimensions: [word, field("odd.words.id")], values: [amount] });
    expect(new Set(rows.slice(0, 3).map((row) => row[0])).size).toBe(1);
    expect((await ask(odd, { values: [of("odd.words.word", "count_distinct"), amount], filters: [{ field: word, test: { op: "in", values: ["WEST"] } }] })).rows).toEqual([[1, 7]]);
    // Each filter and its opposite make the whole, and blanks count as "not".
    expect((await ask(odd, { values: [amount], filters: [{ field: word, test: { op: "not_in", values: ["WEST"] } }] })).rows).toEqual([[8]]);
  });

  it("shows other kinds of values in full", async () => {
    const list = async (name: string) => (await ask(odd, { dimensions: [field(`odd.words.${name}`)], values: [amount] })).rows;
    expect(await list("padded")).toEqual([["ab", 3], ["c", 4], [null, 8]]);
    expect(await list("flag")).toEqual([["false", 2], ["true", 9], [null, 4]]);
    expect(await list("code")).toEqual([["6F9619FF-8B86-D011-B42D-00C04FC964FF", 3], [null, 12]]);
    expect(await list("raw")).toEqual([["0x01", 1], ["0x0100", 2], ["0x02", 4], [null, 8]]);
  });

  it("puts times on the right day, in UTC, with weeks from Monday", async () => {
    const days = async (name: string, grain: Dimension["grain"]) => (await ask(odd, { dimensions: [field(`odd.words.${name}`, grain)], values: [amount] })).rows;
    expect(await days("day", "day")).toEqual([["1899-12-31", 4], ["2026-01-04", 1], ["2026-01-05", 2], [null, 8]]);
    expect(await days("day", "week")).toEqual([["1899-12-25", 4], ["2025-12-29", 1], ["2026-01-05", 2], [null, 8]]);
    expect(await days("day", "weekday")).toEqual([["1", 2], ["7", 5], [null, 8]]);
    expect(await days("zoned", "day")).toEqual([["2026-01-04", 1], ["2026-01-05", 2], [null, 12]]);
    const until = { field: field("odd.words.day"), test: { op: "range", min: "2026-01-04", max: "2026-01-04" } } as const;
    expect((await ask(odd, { values: [amount], filters: [until] })).rows).toEqual([[1]]);
  });

  it("takes any name, and any text in a filter", async () => {
    const strange = { table: "odd.na]me", column: 'co"l' };
    const count: Value = { type: "column", table: strange.table, column: "*", agg: "count" };
    expect((await ask(odd, { dimensions: [strange], values: [count] })).rows).toHaveLength(4);
    for (const [text, found] of [["[1]", 1], ["%", 1], ["X", 2], ["本", 1], ["' or 1=1 --", 0]] as const) {
      expect((await ask(odd, { values: [count], filters: [{ field: strange, test: { op: "contains", text } }] })).rows, text).toEqual([[found]]);
    }
    const other = { table: strange.table, column: "from" };
    expect((await ask(odd, { dimensions: [other, word].slice(0, 1), values: [count] })).rows.reduce((sum, row) => sum + Number(row[1]), 0)).toBe(4);
  });

  it("puts bad values and too many values into words", async () => {
    await expect(ask(odd, { dimensions: [word], filters: [{ field: field("odd.words.day"), test: { op: "range", min: "2026-02-31" } }] })).rejects.toThrow("couldn't work out a value");
    const values = Array.from({ length: 1000 }, (_, i) => `v${i}`);
    const filters = [1, 2, 3].map((): Filter => ({ field: word, test: { op: "not_in", values } }));
    expect((await ask(odd, { values: [amount], filters: filters.slice(0, 2) })).rows).toEqual([[15]]);
    await expect(ask(odd, { values: [amount], filters })).rejects.toThrow("3,000 values, and this database takes at most 2,000");
  });
});

describe("links and rules", () => {
  const zone = field("odd.places.zone");
  const amount = of("odd.words.amount", "sum");
  const link = (theirs: string) => addLink({ dataSourceId: odd, from: "odd.words", to: "odd.places", columns: [["word", theirs]] }, by);

  it("links tables, and refuses a total once a value repeats", async () => {
    await expect(link("wide_place")).rejects.toThrow("different kinds of values (varchar and nvarchar)");
    await expect(link("binary_place")).rejects.toThrow("different kinds of values");
    expect(await link("place")).toEqual({ total: 4, matched: 3 });
    expect((await ask(odd, { dimensions: [zone], values: [amount] })).rows).toEqual([["Z1", 7], [null, 8]]);
    // Equal to "west" for the database, so totals would count twice.
    await onServer(ODD, "insert into odd.places values ('WEST', null, null, 'Z3')");
    await expect(ask(odd, { dimensions: [zone], values: [amount] })).rejects.toThrow("count twice");
    await onServer(ODD, "delete from odd.places where zone = 'Z3'");
    await onServer(ODD, `alter database ${ODD} set allow_snapshot_isolation on`);
    expect((await ask(odd, { dimensions: [zone], values: [amount] })).rows).toEqual([["Z1", 7], [null, 8]]);
    await removeLink((await listLinks(odd))[0]!.id, by);
  });

  it("only trusts an index that keeps every row unique", async () => {
    const sure = async () => (await (await openSource(odd)).catalog()).unique.some((item) => item.table === "odd.places");
    for (const [index, expected] of [["(zone, place) where place is not null", false], ["(place) where place is not null", false]] as const) {
      await onServer(ODD, `create unique index one on odd.places ${index}`);
      expect(await sure(), index).toBe(expected);
      await onServer(ODD, "drop index one on odd.places");
    }
    await onServer(ODD, "create unique index one on odd.numbers (big, id) include (tiny)");
    const { unique } = await (await openSource(odd)).catalog();
    expect(unique).toContainEqual({ table: "odd.numbers", columns: ["big", "id"] });
    await onServer(ODD, "alter index one on odd.numbers disable");
    expect((await (await openSource(odd)).catalog()).unique).not.toContainEqual({ table: "odd.numbers", columns: ["big", "id"] });
  });

  it("limits the rows a person sees", async () => {
    const [sam] = await appDb().insert(users).values({ email: "sam@example.test", name: "Sam", role: "viewer" }).returning();
    await addRule({ dataSourceId: sales, userId: sam!.id, table: region.table, column: region.column, values: ["West"], openTables: [] }, by);
    const everything = await ask(sales, { dimensions: [region], values: [measure("revenue"), measure("spend")] });
    const limited = await ask(sales, { dimensions: [region], values: [measure("revenue"), measure("spend")] }, sam!);
    expect(limited.rows).toEqual(everything.rows.filter((row) => row[0] === "West"));
    await expect(ask(sales, { values: [of("sales.products.*", "count")] }, sam!)).rejects.toThrow("can't be limited");
  });
});

describe("the connection", () => {
  it("only offers columns this user may read", async () => {
    const secret = (await getModel(odd, true)).tables.find((table) => table.name === "secret")!;
    expect(secret.columns.map((column) => column.name)).toEqual(["id", "shown"]);
  });

  it("can't change data with a user that may only read, and warns about one that can", async () => {
    await expect((await openSource(odd)).read("delete from odd.words")).rejects.toThrow("permission was denied");
    const { id, warning } = await addSource({ ...login(ODD, "Too much"), username: "sa", password }, by);
    expect(warning).toContain("can't make a connection read only");
    await removeSource(id, by);
  });

  it.each([
    ["a wrong password", { password: "wrong" }, "refused this user name and password"],
    ["a missing database", { database: "no_such_database" }, 'no database called "no_such_database", or this user'],
    ["a port where nothing listens", { port: 1 }, "Nothing answers at"],
    ["a server that doesn't exist", { host: "nowhere.invalid" }, /no server called|Nothing answers/],
    ["a certificate nobody vouches for", { tls: "verify" }, "certificate can't be checked"],
    ["a database without readable tables", { database: "tempdb" }, "can't read any tables"],
  ] as const)("says what is wrong with %s, and saves nothing", async (_name, change, message) => {
    const before = (await listSources()).length;
    await expect(addSource({ ...login(ODD, "Wrong"), ...change }, by)).rejects.toThrow(message);
    expect(await listSources()).toHaveLength(before);
  });

  it("needs the password again for another kind of database", async () => {
    await expect(changeSource(odd, { ...login(ODD), engine: "postgres", password: "" }, by)).rejects.toThrow("Enter the password again");
  });

  it("stops a slow query, and goes on after it", async () => {
    const database = await openSource(odd);
    const error = await database.read("waitfor delay '00:00:20'; select 1").catch((problem: unknown) => problem);
    expect(database.refusal(error)).toBe("too-slow");
    expect(await database.read("select 1")).toEqual([[1]]);
  });

  it("keeps values out of the error log", async () => {
    const { read } = await openSource(odd);
    const error = await read("select cast(@p1 as int)", ["secret-value"]).catch((problem: unknown) => problem);
    expect(describeError(error)).toContain("SqlServerError 245");
    expect(describeError(error)).toContain("Query: ");
    expect(describeError(error)).not.toContain("secret-value");
    expect(isUnreachable(error)).toBe(false);
  });
});
