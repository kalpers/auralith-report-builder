import { generateKeyPairSync } from "node:crypto";

import { vi } from "vitest";

import { makeSampleData } from "@/db/sample-data";

/** Reaches the stand-in from docker-compose.yml in place of Snowflake. See stand-in/server.py. */
const STAND_IN = "http://127.0.0.1:5437";
export const HOST = "myorg-test.snowflakecomputing.com";

const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
export const keys = pair();
export const otherKeys = pair();

export type Sent = { statement: string; bindings?: Record<string, { value: string }> };
/** Every statement that was sent, oldest first. */
export const sent: Sent[] = [];
/** What to answer in place of the stand-in, once each. */
export const answers: (Response | Error)[] = [];

const realFetch = globalThis.fetch;
vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
  const address = new URL(url);
  if (address.host !== HOST) return realFetch(url, init);
  if (typeof init.body === "string" && address.pathname === "/api/v2/statements") sent.push(JSON.parse(init.body) as Sent);
  const answer = answers.shift();
  if (answer instanceof Error) throw answer;
  return answer ?? realFetch(`${STAND_IN}${address.pathname}${address.search}`, init);
});

async function post(path: string, body: unknown) {
  const response = await realFetch(`${STAND_IN}${path}`, { method: "POST", body: JSON.stringify(body) }).catch(() => undefined);
  if (!response) throw new Error("These tests need the stand-in. Run: npm run snowflake:stand-in");
  if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
}
/** Answers for statements that hold a text. */
export const setKnown = (known: Record<string, Record<string, unknown>[]>) => post("/test/known", known);
export const runInStandIn = (...statements: string[]) => post("/test/run", statements);

const TABLES: Record<keyof ReturnType<typeof makeSampleData>, string> = {
  calendar: "date date, is_weekend boolean",
  regions: "id int, region varchar, country varchar",
  channels: "id int, channel varchar",
  products: "id int, category varchar, product varchar, unit_cost number(10, 2)",
  customers: "id int, customer varchar, segment varchar, region_id int",
  orders: "id int, order_date date, customer_id int, channel_id int, is_returned boolean",
  order_items: "id int, order_id int, product_id int, quantity int, unit_price number(10, 2), discount number(4, 2)",
  marketing_spend: "id int, spend_date date, region_id int, channel_id int, amount number(12, 2)",
};

const literal = (value: string | number | boolean) => (typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value));

const LINKS: [string, string, string, string][] = [
  ["CUSTOMERS", "REGION_ID", "REGIONS", "ID"],
  ["ORDERS", "ORDER_DATE", "CALENDAR", "DATE"], ["ORDERS", "CUSTOMER_ID", "CUSTOMERS", "ID"], ["ORDERS", "CHANNEL_ID", "CHANNELS", "ID"],
  ["ORDER_ITEMS", "ORDER_ID", "ORDERS", "ID"], ["ORDER_ITEMS", "PRODUCT_ID", "PRODUCTS", "ID"],
  ["MARKETING_SPEND", "SPEND_DATE", "CALENDAR", "DATE"], ["MARKETING_SPEND", "REGION_ID", "REGIONS", "ID"], ["MARKETING_SPEND", "CHANNEL_ID", "CHANNELS", "ID"],
];
/** What these commands answer. The columns are those that Snowflake's own JDBC driver reads. */
export const KNOWN = {
  "show primary keys": Object.keys(TABLES).map((table) => ({
    database_name: "SAMPLE", schema_name: "SALES", table_name: table.toUpperCase(), column_name: table === "calendar" ? "DATE" : "ID", key_sequence: 1, constraint_name: "PK",
  })),
  "show imported keys": LINKS.map(([from, column, to, key], i) => ({
    pk_database_name: "SAMPLE", pk_schema_name: "SALES", pk_table_name: to, pk_column_name: key,
    fk_database_name: "SAMPLE", fk_schema_name: "SALES", fk_table_name: from, fk_column_name: column, key_sequence: 1, fk_name: `FK${i}`,
  })),
  "information_schema.table_privileges": [{ writes: 0 }],
};

/** Empties the stand-in, and fills it with the same sample data as PostgreSQL. */
export async function loadStandIn(today: Date) {
  await post("/test/reset", { publicKey: keys.publicKey });
  await setKnown(KNOWN);
  const data = makeSampleData(today);
  await runInStandIn("create schema sales");
  for (const [table, columns] of Object.entries(TABLES)) {
    const names = columns.split(/, (?=[a-z])/).map((column) => column.split(" ")[0]!);
    await runInStandIn(`create table sales.${table} (${columns}, primary key (${names[0]}))`);
    const rows = data[table as keyof typeof data] as Record<string, string | number | boolean>[];
    for (let i = 0; i < rows.length; i += 5000) {
      await runInStandIn(`insert into sales.${table} (${names.join(", ")}) values ${rows.slice(i, i + 5000).map((row) => `(${names.map((name) => literal(row[name]!)).join(", ")})`).join(", ")}`);
    }
  }
}
