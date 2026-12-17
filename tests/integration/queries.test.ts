import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { closeConnections, dataSql } from "@/db";
import { explain } from "@/modules/query/explain";
import { getModel, runQuery } from "@/modules/query/run";
import type { QuerySpec, Value } from "@/modules/reports/definition";
import { sampleMeasures } from "@/modules/reports/sample";

/** Someone without row rules. */
const anyone = { id: randomUUID() };

/** These read the sample database made by `npm run db:setup`, and compare with SQL written by hand. */

const measure = (id: string): Value => ({ type: "measure", id });
const region = { table: "sales.regions", column: "region" };
const channel = { table: "sales.channels", column: "channel" };
const category = { table: "sales.products", column: "category" };
const month = { table: "sales.calendar", column: "date", grain: "month" as const };
const run = (rest: Partial<QuerySpec>) =>
  runQuery(anyone, null, { dimensions: [], values: [], filters: [], measures: sampleMeasures, sort: "category", limit: 5000, ...rest });

afterAll(closeConnections);

describe("the model", () => {
  it("finds tables, types, keys and foreign keys", async () => {
    const model = await getModel(null);
    expect(model.tables).toHaveLength(8);
    expect(model.relationships).toHaveLength(9);
    const orders = model.tables.find((table) => table.name === "orders")!;
    expect(orders.columns.find((column) => column.name === "customer_id")).toMatchObject({ type: "number", isKey: true });
    expect(orders.columns.find((column) => column.name === "is_returned")).toMatchObject({ type: "boolean", isKey: false });
  });
});

describe("numbers", () => {
  it("match SQL written by hand, also when two tables are combined", async () => {
    const byHand = await dataSql()<{ region: string; revenue: number; spend: number }[]>`
      select r.region,
        (select sum(i.quantity * i.unit_price * (1 - i.discount)) from sales.order_items i
         join sales.orders o on o.id = i.order_id join sales.customers c on c.id = o.customer_id
         where c.region_id = r.id)::float8 as revenue,
        (select sum(amount) from sales.marketing_spend s where s.region_id = r.id)::float8 as spend
      from sales.regions r order by 1`;
    const result = await run({ dimensions: [region], values: [measure("revenue"), measure("spend"), measure("return")] });
    expect(result.rows.map((row) => row[0])).toEqual(byHand.map((row) => row.region));
    byHand.forEach((row, i) => {
      expect(result.rows[i]![1]).toBeCloseTo(row.revenue, 2);
      expect(result.rows[i]![2]).toBeCloseTo(row.spend, 2);
      expect(result.rows[i]![3]).toBeCloseTo(row.revenue / row.spend, 6);
    });
  });

  it("add up to the same total however they are split", async () => {
    const total = Number((await run({ values: [measure("revenue")] })).rows[0]![0]);
    for (const dimensions of [[region], [category], [month], [region, channel, category]]) {
      const { rows } = await run({ dimensions, values: [measure("revenue")] });
      expect(rows.reduce((sum, row) => sum + Number(row.at(-1)), 0)).toBeCloseTo(total, 1);
    }
  });

  it("can be split by every kind of date part, and the result works as a filter", async () => {
    for (const grain of ["year", "quarter", "month", "week", "day", "weekday", "month_name"] as const) {
      const field = { ...month, grain };
      const { rows } = await run({ dimensions: [field], values: [measure("orders")] });
      const filtered = await run({ values: [measure("orders")], filters: [{ field, test: { op: "in", values: [String(rows[0]![0])] } }] });
      expect(filtered.rows[0]![0], grain).toBe(rows[0]![1]);
    }
    const weekdays = await run({ dimensions: [{ ...month, grain: "weekday" }], values: [measure("orders")] });
    expect(weekdays.rows.map((row) => row[0])).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  });

  it("follow filters, sorting and limits", async () => {
    const filtered = await run({ dimensions: [region], filters: [{ field: region, test: { op: "not_in", values: ["West"] } }] });
    expect(filtered.rows.flat()).toEqual(["East", "North", "South"]);
    const none = await run({ dimensions: [region], filters: [{ field: region, test: { op: "in", values: [] } }] });
    expect(none.rows).toEqual([]);
    const top = await run({ dimensions: [category], values: [measure("revenue")], sort: "value_desc", limit: 2 });
    expect(top.truncated).toBe(true);
    expect(Number(top.rows[0]![1])).toBeGreaterThan(Number(top.rows[1]![1]));
    const range = await run({
      dimensions: [{ ...month, grain: "day" }],
      filters: [{ field: month, test: { op: "range", min: "2026-01-30", max: "2026-02-02" } }],
    });
    expect(range.rows.flat()).toEqual(["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"]);
  });
});

describe("safety", () => {
  it("can't change the data", async () => {
    await expect(dataSql().unsafe("delete from sales.orders")).rejects.toThrow();
    await expect(dataSql().begin("read write", (tx) => tx`delete from sales.orders`)).rejects.toThrow(/permission denied/);
  });

  it("puts bad dates into words", async () => {
    await expect(
      run({ dimensions: [region], values: [measure("revenue")], filters: [{ field: month, test: { op: "range", min: "2026-02-31" } }] }),
    ).rejects.toThrow(/couldn't work out a value/);
  });
});

describe("explain", () => {
  it("finds the loss planted in the sample's last month", async () => {
    const { rows } = await run({ dimensions: [month] });
    const result = await explain(anyone, null, { value: measure("revenue"), field: month, period: String(rows.at(-1)![0]), filters: [], measures: sampleMeasures });
    const top = result.drivers.map((driver) => [driver.field.column, driver.items[0]!.value]);
    expect(top).toContainEqual(["channel", "Wholesale"]);
    expect(top).toContainEqual(["region", "West"]);
    expect(result.current).toBeLessThan(result.previous);
  });
});
