import { createPublicKey, createVerify } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { appDb, closeConnections, dataSql } from "@/db";
import { dataSources, users } from "@/db/schema";
import { describeError, isUnreachable } from "@/http/error-log";
import { getModel } from "@/modules/query/run";
import type { Dimension, Filter } from "@/modules/reports/definition";
import { openSnowflake, SnowflakeError } from "@/modules/sources/engines/snowflake";
import { addLink, listLinks, removeLink } from "@/modules/sources/links";
import { addRule } from "@/modules/sources/row-rules";
import { dataSourceSchema, type DataSourceInput } from "@/modules/sources/rules";
import { addSource, changeSource, listSources, openSource, removeSource } from "@/modules/sources/sources";

import { anyone, ask, expectSame, field, giveTheSameNumbers, inCapitals, measure, of, region } from "../same-numbers";
import { answers, HOST, KNOWN, keys, loadStandIn, otherKeys, runInStandIn, sent, setKnown } from "./stand-in";

/**
 * These need `npm run snowflake:stand-in`, which isn't Snowflake. They show that the app asks in the way
 * Snowflake's documentation describes, and that the SQL means the same as on PostgreSQL. They can't show how
 * Snowflake itself rounds, compares or converts.
 */

const by = { name: "Ada", email: "ada@example.test" };
const login: DataSourceInput = {
  // These tests change the data, and look at each query that is sent.
  keepMinutes: 0,
  engine: "snowflake", name: "Snow", host: HOST, port: 443, database: "SAMPLE", username: "report_reader", password: keys.privateKey, tls: "verify", warehouse: "TEST_WH", role: "",
};
const address = { ...login, ssl: "verify-full" as const };
const up = <T,>(question: T) => inCapitals(question);
let snow = "";

beforeAll(async () => {
  const [{ next }] = (await dataSql()`select to_char(max(date) + 1, 'YYYY-MM-DD') as next from sales.calendar`) as unknown as [{ next: string }];
  await loadStandIn(new Date(`${next}T00:00:00Z`));
  await runInStandIn(
    "create schema odd",
    `create table odd."na""me" (id int, word varchar, approx float, rate number(20, 12), day timestamp_ntz, "Amount" number(10, 2))`,
    `insert into odd."na""me" values (1, 'West', 0.1, 0.000000000012, '2026-01-04 23:59:59', 1), (2, 'a%b', 0.30000000000000004, 0.5, '2026-01-05 00:00:00', 2), (3, 'west', null, null, null, 4), (4, null, 0.1, 2, null, 8)`,
    "create table odd.places (place varchar, zone varchar)",
    "insert into odd.places values ('West', 'Z1'), ('a%b', 'Z2'), (null, 'none'), (null, 'none')",
  );
  snow = (await addSource(login, by)).id;
});
beforeEach(() => {
  sent.length = 0;
  answers.length = 0;
});
afterAll(closeConnections);

giveTheSameNumbers(() => snow, true);

const ODD = 'ODD.na"me';
const odd = (column: string, grain?: Dimension["grain"]): Dimension => ({ table: ODD, column, ...(grain && { grain }) });
const amount = { type: "column", table: ODD, column: "Amount", agg: "sum" } as const;

describe("one statement", () => {
  it("matches SQL written by hand", async () => {
    const hand = await (await openSource(snow)).read(`
      select r.region, cast((select sum(i.quantity * i.unit_price * (1 - i.discount)) from sales.order_items i
        join sales.orders o on o.id = i.order_id join sales.customers c on c.id = o.customer_id where c.region_id = r.id) as float)
      from sales.regions r order by r.region`);
    expect(hand).toHaveLength(4);
    expectSame((await ask(snow, { dimensions: [up(region)], values: [measure("revenue")] })).rows, hand as never, "by hand");
  });

  it("holds the query and the check of each key it joins over", async () => {
    await ask(snow, { dimensions: [up(region)], values: [measure("revenue")] });
    const asked = sent.filter(({ statement }) => statement.includes("auralith_problem"));
    expect(asked).toHaveLength(1);
    for (const table of ["ORDERS", "CUSTOMERS", "REGIONS"]) expect(asked[0]!.statement).toMatch(new RegExp(`from "SALES"\\."${table}"\\s+where "ID" is not null\\s+group by "ID"\\s+having count\\(\\*\\) > 1`));
    expect(asked[0]!.statement).not.toContain(";");
  });

  it("refuses a total once a key repeats, because Snowflake allows that", async () => {
    await runInStandIn("create table sales.safe as select * from sales.regions", "drop table sales.regions", "create table sales.regions as select * from sales.safe", "insert into sales.regions select * from sales.safe where id = 1");
    await expect(ask(snow, { dimensions: [up(region)], values: [measure("revenue")] })).rejects.toThrow("several rows of Regions have the same ID, so totals would count twice");
    await expect(ask(snow, { values: [measure("revenue")], filters: [{ field: up(region), test: { op: "in", values: ["West"] } }] })).rejects.toThrow("count twice");
    // Questions that don't join it go on.
    expect((await ask(snow, { values: [measure("revenue")] })).rows).toHaveLength(1);
    await runInStandIn("delete from sales.regions", "insert into sales.regions select * from sales.safe", "drop table sales.safe");
    expect((await ask(snow, { dimensions: [up(region)], values: [measure("revenue")] })).rows).toHaveLength(4);
  });

  it("tells no rows from one blank row", async () => {
    const nothing: Filter[] = [{ field: up(region), test: { op: "in", values: ["Nowhere"] } }];
    expect((await ask(snow, { dimensions: [up(region)], values: [measure("revenue")], filters: nothing })).rows).toEqual([]);
    expect((await ask(snow, { values: [measure("revenue")], filters: nothing })).rows).toEqual([[null]]);
  });

  it("reads an answer that comes in parts", async () => {
    const { rows } = await ask(snow, { dimensions: [up(field("sales.customers.customer"))], values: [of("SALES.CUSTOMERS.*", "count")] });
    expect(rows).toHaveLength(600);
    expect(new Set(rows.map((row) => row[0])).size).toBe(600);
  });
});

describe("awkward data", () => {
  it("takes any name, letter case, blank and time", async () => {
    expect((await ask(snow, { dimensions: [odd("WORD")], values: [amount] })).rows).toHaveLength(4);
    const filtered = async (filter: Filter) => (await ask(snow, { values: [amount], filters: [filter] })).rows[0]![0];
    expect(await filtered({ field: odd("WORD"), test: { op: "contains", text: "WEST" } })).toBe(5);
    expect(await filtered({ field: odd("WORD"), test: { op: "contains", text: "%" } })).toBe(2);
    expect(await filtered({ field: odd("WORD"), test: { op: "contains", text: "' or 1=1 --" } })).toBeNull();
    expect(await filtered({ field: odd("WORD"), test: { op: "in", values: ["West"] } })).toBe(1);
    expect(await filtered({ field: odd("WORD"), test: { op: "not_in", values: ["West"] } })).toBe(14);
    expect(await filtered({ field: odd("WORD"), test: { op: "not_in", values: ["West", null] } })).toBe(6);
    expect(await filtered({ field: odd("DAY"), test: { op: "range", min: "2026-01-04", max: "2026-01-04" } })).toBe(1);
    // A blank word can still match by its day or as a blank, and never hides a match in the other field.
    const either = async (...any: Filter[]) => (await ask(snow, { values: [amount], filters: [{ any }] })).rows[0]![0];
    const west: Filter = { field: odd("WORD"), test: { op: "in", values: ["West"] } };
    expect(await either(west, { field: odd("DAY"), test: { op: "in", values: [null] } })).toBe(13);
    expect(await either({ field: odd("DAY"), test: { op: "range", min: "2026-01-05" } }, { field: odd("WORD"), test: { op: "in", values: [null] } })).toBe(10);
    expect((await ask(snow, { dimensions: [odd("DAY", "week")], values: [amount] })).rows).toEqual([["2025-12-29", 1], ["2026-01-05", 2], [null, 12]]);
  });

  it("uses decimals only where they can't round", async () => {
    const sqlOf = async (formula: string) => (await ask(snow, { values: [measure("m")], measures: [{ id: "m", name: "M", formula, format: "number" }] })).sql;
    expect(await sqlOf("SUM(order_items.unit_price * (1 - order_items.discount))")).not.toContain("float)) *");
    // 12 decimals times 2 would be cut to 12.
    expect(await sqlOf('SUM("na""me".rate * "na""me"."Amount")')).toContain('cast(t0."RATE" as float) * cast(t0."Amount" as float)');
    expect(await sqlOf("SUM(order_items.quantity) / 3")).toContain("as float) / nullif(cast(");
  });

  it("puts a bad value into words, and sends values apart from the SQL", async () => {
    await expect(ask(snow, { dimensions: [odd("WORD")], filters: [{ field: odd("DAY"), test: { op: "range", min: "2026-02-31" } }] })).rejects.toThrow("couldn't work out a value");
    expect(sent.at(-1)!.statement).not.toContain("2026-02-31");
    expect(sent.at(-1)!.bindings).toEqual({ 1: { type: "TEXT", value: "2026-02-31" } });
  });
});

describe("links and rules", () => {
  it("links tables, and always checks them", async () => {
    expect(await addLink({ dataSourceId: snow, from: ODD, to: "ODD.PLACES", columns: [["WORD", "PLACE"]] }, by)).toEqual({ total: 4, matched: 2 });
    const zone = { table: "ODD.PLACES", column: "ZONE" };
    expect((await ask(snow, { dimensions: [zone], values: [amount] })).rows).toEqual([["Z1", 1], ["Z2", 2], [null, 12]]);
    await runInStandIn("insert into odd.places values ('West', 'Z3')");
    await expect(ask(snow, { dimensions: [zone], values: [amount] })).rejects.toThrow("count twice");
    await runInStandIn("delete from odd.places where zone = 'Z3'");
    await removeLink((await listLinks(snow))[0]!.id, by);
  });

  it("leaves out empty text when asked", async () => {
    await runInStandIn(`insert into odd."na""me" values (91, '', null, null, null, 16), (92, '  ', null, null, null, 32)`, "insert into odd.places values ('', 'E1'), ('', 'E2'), ('  ', 'E3')");
    const input = { dataSourceId: snow, from: ODD, to: "ODD.PLACES", columns: [["WORD", "PLACE"]] as [string, string][] };
    await expect(addLink(input, by)).rejects.toThrow('Choose "Ignore empty text"');
    expect(await addLink({ ...input, ignoreEmpty: true }, by)).toEqual({ total: 6, matched: 2 });
    expect((await ask(snow, { dimensions: [{ table: "ODD.PLACES", column: "ZONE" }], values: [amount] })).rows).toEqual([["Z1", 1], ["Z2", 2], [null, 60]]);
    await removeLink((await listLinks(snow))[0]!.id, by);
    await runInStandIn(`delete from odd."na""me" where id > 90`, "delete from odd.places where zone in ('E1', 'E2', 'E3')");
  });

  it("limits the rows a person sees", async () => {
    const [sam] = await appDb().insert(users).values({ email: "sam@example.test", name: "Sam", role: "viewer" }).returning();
    await addRule({ dataSourceId: snow, userId: sam!.id, ...up(region), values: ["West"], openTables: [] } as Parameters<typeof addRule>[0], by);
    const question = { dimensions: [up(region)], values: [measure("revenue"), measure("spend")] };
    const everything = await ask(snow, question, anyone);
    expect((await ask(snow, question, sam!)).rows).toEqual(everything.rows.filter((row) => row[0] === "West"));
    await expect(ask(snow, { values: [of("SALES.PRODUCTS.*", "count")] }, sam!)).rejects.toThrow("can't be limited");
  });
});

describe("the connection", () => {
  it("proves who it is with a token that only the private key can make", async () => {
    let authorization = "";
    const stubbed = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      authorization = new Headers(init?.headers).get("authorization")!;
      expect(init?.redirect).toBe("error");
      return stubbed(url, init);
    };
    try {
      await openSnowflake({ ...address, host: HOST }, 1).read("select 1");
    } finally {
      globalThis.fetch = stubbed;
    }
    const [head, body, signature] = authorization.replace("Bearer ", "").split(".") as [string, string, string];
    expect(createVerify("RSA-SHA256").update(`${head}.${body}`).verify(createPublicKey(keys.publicKey), signature, "base64url")).toBe(true);
    expect(JSON.parse(Buffer.from(body, "base64url").toString())).toMatchObject({ sub: "MYORG-TEST.REPORT_READER" });
  });

  it("never shows or stores the private key", async () => {
    const stored = JSON.stringify([await appDb().select().from(dataSources), await listSources()]);
    expect(stored).not.toContain("PRIVATE KEY");
    expect(await listSources()).toMatchObject([{ name: "Snow", warehouse: "TEST_WH", role: null }]);
  });

  it.each([
    ["a key that belongs to someone else", { password: otherKeys.privateKey }, "refused this user and key"],
    ["something that isn't a key", { password: "secret-text" }, "private key can't be read"],
    ["a warehouse that doesn't exist", { warehouse: "NOPE" }, "Snowflake answered: No active warehouse"],
    ["a database that doesn't exist", { database: "NOPE" }, "Snowflake answered: The requested database"],
  ])("says what is wrong with %s, and saves nothing", async (_name, change, message) => {
    await expect(addSource({ ...login, name: "Wrong", ...change }, by)).rejects.toThrow(message);
    expect(await listSources()).toHaveLength(1);
  });

  it("only goes to Snowflake's own addresses", () => {
    for (const host of ["example.com", "snowflakecomputing.com", "x.snowflakecomputing.com.example.com", "127.0.0.1"]) expect(dataSourceSchema.safeParse({ ...login, host }).success, host).toBe(false);
    for (const change of [{ port: 80 }, { tls: "off" }, { warehouse: "" }]) expect(dataSourceSchema.safeParse({ ...login, ...change }).success).toBe(false);
    expect(dataSourceSchema.safeParse(login).success).toBe(true);
  });

  it("warns about a user that can write, and checks a new warehouse before saving it", async () => {
    await setKnown({ ...KNOWN, "information_schema.table_privileges": [{ writes: 3 }] });
    const { id, warning } = await addSource({ ...login, name: "Writer" }, by);
    expect(warning).toContain("Snowflake can't make a connection read only");
    await removeSource(id, by);
    await setKnown(KNOWN);
    await expect(changeSource(snow, { ...login, password: "", warehouse: "NOPE" }, by)).rejects.toThrow("No active warehouse");
    await expect(changeSource(snow, { ...login, password: "", username: "other" }, by)).rejects.toThrow("Enter the password again");
  });

  it("goes on without foreign keys when Snowflake doesn't know that command", async () => {
    const database = openSnowflake({ ...address }, 1);
    const stubbed = globalThis.fetch;
    globalThis.fetch = async (url, init) =>
      String(init?.body).includes("show imported keys") ? Response.json({ code: "001003", sqlState: "42000", message: "syntax error" }, { status: 422 }) : stubbed(url, init);
    try {
      const { model } = await database.catalog();
      expect([model.tables.length > 0, model.relationships]).toEqual([true, []]);
    } finally {
      globalThis.fetch = stubbed;
    }
  });

  const database = () => openSnowflake(address, 2);
  const done = (data: string[][]) => Response.json({ statementHandle: "h", data, resultSetMetaData: { rowType: [{ name: "N", type: "FIXED" }], partitionInfo: [{}] } });

  it("waits for an answer that isn't ready, and tries again when Snowflake is busy", async () => {
    answers.push(Response.json({ statementHandle: "h" }, { status: 202 }), Response.json({}, { status: 202 }), done([["7"]]));
    expect(await database().read("select 7")).toEqual([[7]]);
    answers.push(Response.json({}, { status: 429 }), done([["8"]]));
    expect(await database().read("select 8")).toEqual([[8]]);
  });

  it("tells a slow query, a missing table and a server that is down apart", async () => {
    const failed = (answer: Response | Error) => {
      answers.push(answer);
      return database().read("select 'x'", ["secret-value"]).catch((error: unknown) => error);
    };
    const { refusal } = database();
    expect(refusal(await failed(Response.json({}, { status: 408 })))).toBe("too-slow");
    expect(refusal(await failed(Response.json({ code: "002003", sqlState: "42S02", message: "gone" }, { status: 422 })))).toBe("changed");
    expect(isUnreachable(await failed(new TypeError("fetch failed", { cause: Object.assign(new Error("no"), { code: "ENOTFOUND" }) })))).toBe(true);
    expect(isUnreachable(await failed(Response.json({}, { status: 503 })))).toBe(true);
    const bad = await failed(Response.json({ code: "100038", sqlState: "22018", message: "Numeric value 'secret-value' is not recognized" }, { status: 422 }));
    expect(bad).toBeInstanceOf(SnowflakeError);
    expect(describeError(bad)).toContain("SnowflakeError 100038");
    expect(describeError(bad)).not.toContain("secret-value");
  });

  it("finds the fields again after a change", async () => {
    expect((await getModel(snow, true)).tables.find((table) => table.key === "SALES.ORDERS")!.columns.map((column) => column.label)).toContain("Order date");
  });
});
