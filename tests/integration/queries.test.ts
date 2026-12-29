import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { byPath, matrixQuestions, pathKey } from "@/components/designer/matrix-layout";
import { closeConnections, dataSql } from "@/db";
import { explain } from "@/modules/query/explain";
import { getModel, runQuery } from "@/modules/query/run";
import { newVisual, visualQuery } from "@/modules/reports/build";
import type { Condition, Filter, QuerySpec, Value } from "@/modules/reports/definition";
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

  it("of a matrix match SQL written by hand, with every subtotal and total", async () => {
    const visual = { ...newVisual("matrix", { x: 0, y: 0 }), category: [region, category], series: [{ ...month, grain: "year" as const }, channel], values: [measure("revenue"), measure("margin")] };
    const spec = visualQuery(await getModel(null), visual, [], [], sampleMeasures)!;
    const { columnTotals, rowTotals, grandTotal, groups } = matrixQuestions(visual, spec);
    // A margin can't be added up, so each level is worked out from the order items.
    const byHand = await dataSql()<{ region: string | null; category: string | null; year: string | null; channel: string | null; level: number; revenue: number; margin: number }[]>`
      with lines as (
        select r.region, p.category, to_char(date_trunc('year', o.order_date), 'YYYY-MM-DD') as year, h.channel,
          i.quantity * i.unit_price * (1 - i.discount) as revenue, i.quantity * p.unit_cost as cost
        from sales.order_items i join sales.products p on p.id = i.product_id join sales.orders o on o.id = i.order_id
        join sales.channels h on h.id = o.channel_id join sales.customers c on c.id = o.customer_id join sales.regions r on r.id = c.region_id
      )
      select region, category, year, channel, grouping(region, category, year, channel)::int as level,
        sum(revenue)::float8 as revenue, ((sum(revenue) - sum(cost)) / sum(revenue))::float8 as margin
      from lines group by grouping sets ((region, category, year, channel), (region, year, channel), (region, category), (region), (year, channel), ())`;
    // Each bit of the level is a field that was left out.
    const parts: [QuerySpec, number][] = [[spec, 0b0000], [groups[0]!.cells, 0b0100], [rowTotals!, 0b0011], [groups[0]!.totals!, 0b0111], [columnTotals!, 0b1100], [grandTotal!, 0b1111]];
    expect(groups).toHaveLength(1);
    for (const [question, level] of parts) {
      const { rows, truncated } = await run(question);
      const hand = byHand.filter((row) => row.level === level);
      expect([rows.length, truncated], String(level)).toEqual([hand.length, false]);
      const found = byPath(rows, question.dimensions.length);
      for (const row of hand) {
        const path = [row.region, row.category, row.year, row.channel].filter((_, i) => !(level & (8 >> i)));
        const [revenue, margin] = found.get(pathKey(path))!;
        expect(revenue, pathKey(path)).toBeCloseTo(row.revenue, 2);
        expect(margin, pathKey(path)).toBeCloseTo(row.margin, 9);
      }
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

  it("follow groups where one match is enough, as in SQL written by hand", async () => {
    const west: Filter = { field: region, test: { op: "in", values: ["West"] } };
    const online: Filter = { field: channel, test: { op: "in", values: ["Online"] } };
    const large: Filter = { field: { table: "sales.order_items", column: "quantity" }, test: { op: "range", min: "5" } };
    const year: Filter = { field: { ...month, grain: "day" }, test: { op: "range", min: "2026-01-01" } };
    const notEast: Filter = { field: region, test: { op: "not_in", values: ["East"] } };
    const sql = dataSql();
    const cases: [Condition[], ReturnType<typeof sql>][] = [
      [[{ any: [west, online] }], sql`r.region = 'West' or h.channel = 'Online'`],
      [[{ any: [west, online] }, year], sql`(r.region = 'West' or h.channel = 'Online') and o.order_date >= '2026-01-01'`],
      [[{ any: [west, online] }, { any: [large, year] }], sql`(r.region = 'West' or h.channel = 'Online') and (i.quantity >= 5 or o.order_date >= '2026-01-01')`],
      [[{ any: [large, online, year] }, notEast], sql`(i.quantity >= 5 or h.channel = 'Online' or o.order_date >= '2026-01-01') and r.region <> 'East'`],
      [[{ any: [west] }], sql`r.region = 'West'`],
    ];
    const seen = new Set<number>();
    for (const [filters, where] of cases) {
      const hand = await sql<{ category: string; revenue: number; orders: number }[]>`
        select p.category, sum(i.quantity * i.unit_price * (1 - i.discount))::float8 as revenue, count(*)::int as lines
        from sales.order_items i join sales.products p on p.id = i.product_id join sales.orders o on o.id = i.order_id
        join sales.channels h on h.id = o.channel_id join sales.customers c on c.id = o.customer_id join sales.regions r on r.id = c.region_id
        where ${where} group by 1 order by 1`.values();
      const { rows, skippedFilters } = await run({ dimensions: [category], values: [measure("revenue"), { type: "column", table: "sales.order_items", column: "*", agg: "count" }], filters });
      expect(skippedFilters).toEqual([]);
      expect(rows.map((row) => [row[0], row[2]])).toEqual(hand.map((row) => [row[0], row[2]]));
      rows.forEach((row, i) => expect(Number(row[1])).toBeCloseTo(Number(hand[i]![1]), 2));
      seen.add(rows.reduce((sum, row) => sum + Number(row[2]), 0));
    }
    expect(seen.size).toBe(cases.length);
  });

  it("leave a group out of a total it can't reach, and say so", async () => {
    const filters: Condition[] = [{ any: [{ field: region, test: { op: "in", values: ["West"] } }, { field: category, test: { op: "in", values: ["Desks"] } }] }];
    const result = await run({ values: [measure("revenue"), measure("spend")], filters });
    const [hand] = await dataSql()`
      select (select sum(i.quantity * i.unit_price * (1 - i.discount)) from sales.order_items i join sales.products p on p.id = i.product_id
        join sales.orders o on o.id = i.order_id join sales.customers c on c.id = o.customer_id join sales.regions r on r.id = c.region_id
        where r.region = 'West' or p.category = 'Desks')::float8 as revenue, (select sum(amount) from sales.marketing_spend)::float8 as spend`;
    expect(Number(result.rows[0]![0])).toBeCloseTo(hand!.revenue, 2);
    expect(Number(result.rows[0]![1])).toBeCloseTo(hand!.spend, 2);
    expect(result.skippedFilters).toEqual(["Regions: Region or Products: Category"]);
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

  it("keeps to groups of filters", async () => {
    const filters: Condition[] = [{ any: [{ field: region, test: { op: "in", values: ["West"] } }, { field: channel, test: { op: "in", values: ["Online"] } }] }];
    const result = await explain(anyone, null, { value: measure("revenue"), field: month, period: "2026-03-01", filters, measures: sampleMeasures });
    const hand = await dataSql()`
      select sum(i.quantity * i.unit_price * (1 - i.discount))::float8 as revenue from sales.order_items i
      join sales.orders o on o.id = i.order_id join sales.channels h on h.id = o.channel_id join sales.customers c on c.id = o.customer_id
      join sales.regions r on r.id = c.region_id where (r.region = 'West' or h.channel = 'Online') and o.order_date >= '2026-02-01' and o.order_date < '2026-04-01'
      group by date_trunc('month', o.order_date) order by date_trunc('month', o.order_date)`;
    expect(result.previous).toBeCloseTo(hand[0]!.revenue, 2);
    expect(result.current).toBeCloseTo(hand[1]!.revenue, 2);
  });
});
