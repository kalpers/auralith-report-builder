import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections, dataSql } from "@/db";
import { fieldNames } from "@/db/schema";
import { explain } from "@/modules/query/explain";
import { getModel, runQuery } from "@/modules/query/run";
import { modelForReport } from "@/modules/query/viewer";
import { findColumn, findTable, offeredTables } from "@/modules/model/types";
import type { QuerySpec, ReportDefinition } from "@/modules/reports/definition";
import { sampleMeasures } from "@/modules/reports/sample";
import { listNames, saveNames } from "@/modules/sources/names";
import { fieldNamesSchema, type FieldNamesInput } from "@/modules/sources/rules";
import { addSource, removeSource } from "@/modules/sources/sources";

/** Someone without row rules. */
const anyone = { id: randomUUID() };
const by = { name: "Ada", email: "ada@example.test" };

type Change = FieldNamesInput["fields"][number];
const change = (table: string, column: string | null, rest: Partial<Change>): Change => ({ table: `sales.${table}`, column, label: "", description: "", hidden: false, ...rest });
const save = (...fields: Change[]) => saveNames({ dataSourceId: null, fields }, by);

const region = { table: "sales.regions", column: "region" };
const channel = { table: "sales.channels", column: "channel" };
const month = { table: "sales.calendar", column: "date", grain: "month" as const };
const revenue = { type: "measure" as const, id: "revenue" };
const ask = (rest: Partial<QuerySpec> = {}) =>
  runQuery(anyone, null, { dimensions: [region], values: [revenue], filters: [], measures: sampleMeasures, sort: "category", limit: 1000, ...rest });

beforeEach(async () => { await appDb().delete(fieldNames); });
afterAll(closeConnections);

describe("numbers", () => {
  it("stay the same as SQL written by hand, whatever is renamed or hidden", async () => {
    const hand = await dataSql()<{ region: string; revenue: number }[]>`
      select r.region, sum(i.quantity * i.unit_price * (1 - i.discount))::float8 as revenue
      from sales.order_items i join sales.orders o on o.id = i.order_id
      join sales.customers c on c.id = o.customer_id join sales.regions r on r.id = c.region_id group by 1 order by 1`;
    const before = await ask();
    // Names that swap two columns, look like SQL, or hide a table on the way from one to the other.
    await save(
      change("order_items", "unit_price", { label: "Discount" }), change("order_items", "discount", { label: "Unit price" }),
      change("regions", "region", { label: '"; drop table x --' }), change("regions", null, { label: "Orders" }), change("orders", null, { label: "Regions" }),
      change("customers", null, { hidden: true }), change("order_items", "quantity", { hidden: true }),
    );
    const after = await ask();
    expect(after.sql).toBe(before.sql);
    expect(after.rows.map((row) => row[0])).toEqual(hand.map((row) => row.region));
    hand.forEach((row, i) => expect(after.rows[i]![1]).toBeCloseTo(row.revenue, 2));
  });

  it("a hidden field can still be filtered by, and problems use the new names", async () => {
    await save(change("channels", "channel", { label: "Sales route", hidden: true }));
    const [hand] = await dataSql()`
      select sum(i.quantity * i.unit_price * (1 - i.discount))::float8 as revenue from sales.order_items i
      join sales.orders o on o.id = i.order_id join sales.channels c on c.id = o.channel_id where c.channel = 'Wholesale'`;
    const filters: QuerySpec["filters"] = [{ field: channel, test: { op: "in", values: ["Wholesale"] } }];
    expect((await ask({ dimensions: [], filters })).rows[0]![0]).toBeCloseTo(hand!.revenue, 2);
    await expect(ask({ dimensions: [], values: [{ type: "column", ...channel, agg: "sum" }] })).rejects.toThrow("Channels: Sales route isn't a number");
  });

  it("explaining a change doesn't bring up hidden fields", async () => {
    const period = String((await ask({ dimensions: [month] })).rows.at(-1)![0]);
    const fields = async () =>
      (await explain(anyone, null, { value: revenue, field: month, period, filters: [], measures: sampleMeasures })).drivers.map((driver) => driver.field.column);
    expect(await fields()).toEqual(expect.arrayContaining(["channel", "region"]));
    await save(change("channels", "channel", { hidden: true }), change("regions", null, { hidden: true }));
    const left = await fields();
    expect(left.length).toBeGreaterThan(0);
    expect(left).not.toContain("channel");
    expect(left).not.toContain("region");
  });
});

describe("names", () => {
  it("count at once, and go back to the database's own when emptied", async () => {
    await save(change("orders", null, { label: "Sales orders", description: "One row for each order" }), change("regions", "region", { label: "Area", hidden: true }));
    const model = await getModel(null);
    expect(findTable(model, "sales.orders")).toMatchObject({ label: "Sales orders", description: "One row for each order" });
    expect(findColumn(model, region.table, region.column)).toMatchObject({ label: "Area", hidden: true });
    expect(offeredTables(model).find((table) => table.key === region.table)!.columns.map((column) => column.name)).not.toContain("region");
    const { tables } = await save(change("orders", null, {}), change("regions", "region", { label: "Region" }));
    expect(tables.find((table) => table.key === "sales.orders")).not.toHaveProperty("description");
    expect(findTable(await getModel(null), "sales.orders")!.label).toBe("Orders");
    expect(await listNames(null)).toEqual([]);
  });

  it("only change what was sent, also when two people save at the same time", async () => {
    await save(change("regions", "region", { label: "Area" }));
    await Promise.all([save(change("orders", null, { label: "One" })), save(change("orders", null, { label: "Two" })), save(change("channels", "channel", { label: "Route" }))]);
    const names = await listNames(null);
    expect(names).toHaveLength(3);
    expect(names.map((item) => item.label)).toEqual(expect.arrayContaining(["Area", "Route"]));
  });

  it("must differ within a table, unless one is hidden", async () => {
    await expect(save(change("order_items", "quantity", { label: "discount" }))).rejects.toThrow('would both be called "discount" in Order items');
    await expect(save(change("orders", null, { label: "Products" }))).rejects.toThrow("sales.orders and sales.products would both be called");
    expect(await listNames(null)).toEqual([]);
    await save(change("order_items", "discount", { hidden: true }), change("order_items", "quantity", { label: "Discount" }));
    await expect(save(change("order_items", "discount", {}))).rejects.toThrow("would both be called");
  });

  it("are refused for fields that don't exist, and when they are too long or on two lines", async () => {
    await expect(save(change("orders", "nothing", { label: "x" }))).rejects.toThrow("The database has no sales.orders.nothing");
    await expect(save(change("nothing", null, { label: "x" }))).rejects.toThrow("The database has no sales.nothing");
    const valid = (rest: Partial<Change>) => fieldNamesSchema.safeParse({ dataSourceId: null, fields: [change("orders", null, rest)] }).success;
    expect(valid({ label: "Umsatz (€)" })).toBe(true);
    expect([valid({ label: "x".repeat(81) }), valid({ label: "a\nb" }), valid({ description: "a\0b" })]).toEqual([false, false, false]);
    expect(fieldNamesSchema.safeParse({ dataSourceId: null, fields: [] }).success).toBe(false);
  });

  it("belong to one database, and go with it", async () => {
    const reader = new URL(env().DATA_DATABASE_URL!);
    const { id } = await addSource({
      engine: "postgres", name: "The same again", host: reader.hostname, port: Number(reader.port), database: reader.pathname.slice(1), tls: "off",
      username: decodeURIComponent(reader.username), password: decodeURIComponent(reader.password),
    }, by);
    await saveNames({ dataSourceId: id, fields: [change("orders", null, { label: "Elsewhere" })] }, by);
    expect(findTable(await getModel(id), "sales.orders")!.label).toBe("Elsewhere");
    expect(findTable(await getModel(null), "sales.orders")!.label).toBe("Orders");
    await removeSource(id, by);
    expect(await appDb().select().from(fieldNames)).toEqual([]);
  });

  it("reach viewers only for the fields of their report, without descriptions", async () => {
    await save(change("regions", "region", { label: "Area", description: "For builders", hidden: true }), change("channels", "channel", { label: "Secret route" }));
    const definition: ReportDefinition = {
      version: 1, measures: [], pages: [{ id: "one", name: "One", filters: [{ any: [{ field: region, test: { op: "in", values: [] } }] }], visuals: [] }],
    };
    const { tables } = modelForReport(await getModel(null), definition);
    expect(tables).toEqual([
      { key: "sales.regions", schema: "sales", name: "regions", label: "Regions", columns: [{ name: "region", label: "Area", type: "text", isKey: false }] },
    ]);
  });
});
