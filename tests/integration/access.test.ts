/// <reference types="vite/client" />
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections, dataSql } from "@/db";
import { accountLinks, reports, sessions, users } from "@/db/schema";
import { administratorLink, changePerson, invite, newLink, takeOverReports } from "@/modules/accounts/people";
import type { Role } from "@/modules/accounts/roles";
import { changePassword, personForLink, personForSession, redeemLink, signIn } from "@/modules/accounts/sign-in";
import type { Filter, ReportDefinition, Visual } from "@/modules/reports/definition";
import { sampleReport } from "@/modules/reports/sample";
import { listReports } from "@/modules/reports/store";
import { openSource } from "@/modules/sources/sources";

/** Calls the real routes, with a pretend browser that holds one session cookie. */
const jar = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (jar.value ? { value: jar.value } : undefined),
    set: (_name: string, value: string) => { jar.value = value || undefined; },
  }),
}));

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
const modules = import.meta.glob<Record<string, Handler>>("../../src/app/api/**/route.ts");
const load = (route: string) => modules[`../../src/app/api/${route}/route.ts`]!();
const MISSING = "00000000-0000-4000-8000-000000000000";
/** The database in .env, as builders ask for it. */
const BUILT_IN = { dataSourceId: null };
const PASSWORD = "wooden lamp by the sea";
const by = { name: "Ada", email: "ada@example.test" };

async function call(session: string | undefined, method: string, route: string, body?: unknown, id: string = MISSING) {
  const handlers = await load(route);
  jar.value = session;
  const request = new Request("http://localhost:3300/", { method, ...(method !== "GET" && { body: JSON.stringify(body ?? {}) }) });
  const response = await handlers[method]!(request, { params: Promise.resolve({ id }) });
  return { status: response.status, json: await response.json() };
}

const secretIn = (link: string) => link.split("/").at(-1)!;
const people = {} as Record<"admin" | "owner" | "editor" | "reader" | "viewer" | "stranger", { id: string; session: string }>;

async function join(name: keyof typeof people, role: Role) {
  const email = `${name}@example.test`;
  const link = name === "admin" ? (await administratorLink({ email, name }))! : await invite({ email, name, role }, by);
  const session = await redeemLink(secretIn(link), PASSWORD);
  people[name] = { id: (await personForSession(session))!.id, session };
}

let report: string;
const definition: ReportDefinition = sampleReport();
const west: Filter = { field: { table: "sales.regions", column: "region" }, test: { op: "in", values: ["West"] } };

beforeAll(async () => {
  await appDb().insert(reports).values({ name: "From before accounts", definition });
  await join("admin", "admin");
  await join("owner", "builder");
  await join("editor", "builder");
  await join("reader", "builder");
  await join("viewer", "viewer");
  await join("stranger", "viewer");
  report = (await call(people.owner.session, "POST", "reports", { name: "Shared", dataSourceId: null })).json.id;
  await call(people.owner.session, "PUT", "reports/[id]", { revision: 1, name: "Shared", definition }, report);
  const shared = await call(people.owner.session, "PUT", "reports/[id]/shares", {
    everyone: "none",
    shares: [
      { userId: people.editor.id, canEdit: true },
      { userId: people.reader.id, canEdit: false },
      { userId: people.viewer.id, canEdit: true },
    ],
  }, report);
  expect(shared.status).toBe(200);
});

afterAll(closeConnections);

describe("every route", () => {
  const routes = Object.keys(modules).map((file) => file.replace("../../src/app/api/", "").replace("/route.ts", ""));
  const open = ["POST session", "POST welcome"];

  it("refuses people who aren't signed in", async () => {
    expect(routes.length).toBeGreaterThan(9);
    for (const route of routes) {
      const handlers = await load(route);
      for (const method of Object.keys(handlers)) {
        if (open.includes(`${method} ${route}`)) continue;
        expect((await call(undefined, method, route)).status, `${method} ${route}`).toBe(401);
        expect((await call("made-up", method, route)).status, `${method} ${route}`).toBe(401);
      }
    }
  });

  it("keeps people and databases to administrators", async () => {
    for (const [method, route] of [["POST", "data-sources"], ["PUT", "data-sources/[id]"], ["DELETE", "data-sources/[id]"], ["POST", "links"], ["DELETE", "links/[id]"], ["PUT", "fields"], ["POST", "row-rules"], ["PUT", "row-rules/[id]"], ["DELETE", "row-rules/[id]"], ["POST", "people"], ["PATCH", "people/[id]"], ["POST", "people/[id]/link"], ["POST", "people/[id]/take-over"]] as const) {
      expect((await call(people.owner.session, method, route, {}, people.admin.id)).status, route).toBe(403);
      expect((await call(people.viewer.session, method, route, {}, people.admin.id)).status, route).toBe(403);
    }
  });
});

describe("reports", () => {
  const save = { revision: -1, name: "Changed", definition };
  const sharing = { everyone: "view", shares: [] };
  // A stale revision tells "may save" (409) from "may not" (403, 404) without changing anything.
  it.each([
    ["admin", 404, 404], ["stranger", 404, 404], ["reader", 403, 403], ["viewer", 403, 403], ["editor", 409, 403], ["owner", 409, 200],
  ] as const)("%s", async (name, saving, reading) => {
    const { session } = people[name];
    expect((await call(session, "PUT", "reports/[id]", save, report)).status).toBe(saving);
    expect((await call(session, "GET", "reports/[id]/shares", undefined, report)).status).toBe(reading);
    if (name === "owner") return;
    expect((await call(session, "PUT", "reports/[id]/shares", sharing, report)).status).toBe(reading);
    expect((await call(session, "DELETE", "reports/[id]", undefined, report)).status).toBe(reading);
  });

  it("answers the same for a hidden report and a missing one", async () => {
    expect(await call(people.stranger.session, "DELETE", "reports/[id]", {}, report)).toEqual(await call(people.stranger.session, "DELETE", "reports/[id]", {}, MISSING));
  });

  it("lets only builders make reports", async () => {
    expect((await call(people.viewer.session, "POST", "reports", { name: "Mine", dataSourceId: null })).status).toBe(403);
  });

  it("lets builders copy what they can open, as a private report of their own", async () => {
    const copy = (name: keyof typeof people, id = report) => call(people[name].session, "POST", "reports/[id]/copy", undefined, id);
    for (const [name, status] of [["admin", 404], ["stranger", 404], ["viewer", 403]] as const) expect((await copy(name)).status, name).toBe(status);
    expect((await copy("reader", MISSING)).status).toBe(404);

    const { status, json } = await copy("reader");
    expect(status).toBe(200);
    const [original] = await appDb().select().from(reports).where(eq(reports.id, report));
    const [made] = await appDb().select().from(reports).where(eq(reports.id, json.id));
    expect(made).toMatchObject({ name: "Shared copy", ownerId: people.reader.id, everyone: "none", revision: 1, definition: original!.definition, dataSourceId: original!.dataSourceId });
    // The people the first report is shared with don't come along, and its owner doesn't either.
    for (const name of ["owner", "editor", "viewer"] as const) expect((await call(people[name].session, "PUT", "reports/[id]", save, json.id)).status, name).toBe(404);
    expect((await call(people.reader.session, "PUT", "reports/[id]", { ...save, revision: 1, name: "x".repeat(120) }, json.id)).status).toBe(200);
    const again = await copy("reader", json.id);
    const [long] = await appDb().select().from(reports).where(eq(reports.id, again.json.id));
    expect(long!.name).toBe(`${"x".repeat(115)} copy`);
  });

  it("gives reports from before accounts to the first administrator", async () => {
    const [old] = await appDb().select().from(reports).where(eq(reports.name, "From before accounts"));
    expect(old!.ownerId).toBe(people.admin.id);
  });
});

describe("what a viewer can read", () => {
  const revenue = { type: "measure" as const, id: "revenue" };
  const page = definition.pages.find((item) => item.visuals.some((visual) => visual.type !== "slicer" && visual.category.length && visual.values.length))!;
  const visual: Visual = page.visuals.find((item) => item.type !== "slicer" && item.category.length && item.values.length)!;
  const source = () => ({ reportId: report, pageId: page.id, visualId: visual.id });
  const spec = (rest: object = {}) => ({
    dimensions: [visual.category[0]!], values: visual.values, filters: [], measures: definition.measures, sort: "category", limit: 1000, source: source(), ...rest,
  });
  const ask = (body: object, session = people.viewer.session) => call(session, "POST", "query", body);

  it("sees the shared visual, with the same numbers as the owner and no SQL", async () => {
    const mine = await ask(spec());
    const owners = await ask(spec({ source: BUILT_IN }), people.owner.session);
    expect(mine.status).toBe(200);
    expect(mine.json.rows.length).toBeGreaterThan(0);
    expect(mine.json.rows).toEqual(owners.json.rows);
    expect(mine.json).toMatchObject({ sql: "", params: [] });
  });

  it("must say which database it is for", async () => {
    for (const { session } of [people.viewer, people.owner]) expect((await ask(spec({ source: undefined }), session)).status).toBe(400);
  });

  it("can't ask for anything else", async () => {
    const email = { table: "sales.customers", column: "name" };
    expect((await ask(spec({ source: BUILT_IN }))).status).toBe(403);
    expect((await ask(spec({ dimensions: [email] }))).status).toBe(403);
    expect((await ask(spec({ values: [{ type: "column", table: "sales.orders", column: "id", agg: "count" }] }))).status).toBe(403);
    expect((await ask(spec({ filters: [{ field: email, test: { op: "contains", text: "a" } }] }))).status).toBe(403);
    expect((await ask(spec({ source: { ...source(), visualId: "other" } }))).status).toBe(403);
    expect((await ask(spec(), people.stranger.session)).status).toBe(404);
    expect((await call(people.viewer.session, "POST", "model", BUILT_IN)).status).toBe(403);
    const explain = { value: visual.values[0], field: { ...email, grain: "month" }, period: "2026-01-01", filters: [], measures: [] };
    expect((await call(people.viewer.session, "POST", "explain", { ...explain, source: BUILT_IN })).status).toBe(403);
    expect((await call(people.viewer.session, "POST", "explain", { ...explain, source: source() })).status).toBe(403);
  });

  it("gets the totals of a shared pivot table, but no field outside it", async () => {
    const [region, category, channel] = [{ table: "sales.regions", column: "region" }, { table: "sales.products", column: "category" }, { table: "sales.channels", column: "channel" }];
    const pivot: Visual = { ...visual, id: "pivot", type: "matrix", layout: "flat", totals: true, category: [region, category], series: [channel, { table: "sales.calendar", column: "date", grain: "year" }], values: [revenue] };
    const own: ReportDefinition = { ...definition, pages: [{ id: "one", name: "One", filters: [], visuals: [pivot] }] };
    const { json } = await call(people.owner.session, "POST", "reports", { name: "Pivot", dataSourceId: null });
    expect((await call(people.owner.session, "PUT", "reports/[id]", { revision: 1, name: "Pivot", definition: own }, json.id)).status).toBe(200);
    await call(people.owner.session, "PUT", "reports/[id]/shares", { everyone: "view", shares: [] }, json.id);
    const part = (dimensions: object[]) => ask(spec({ dimensions, values: [revenue], source: { reportId: json.id, pageId: "one", visualId: "pivot" } }));
    for (const dimensions of [[...pivot.category, ...pivot.series], pivot.category, pivot.series, [region], []]) expect((await part(dimensions)).status).toBe(200);
    expect((await part([region, { table: "sales.customers", column: "customer" }])).status).toBe(403);
  });

  it("gets the saved measures and filters, whatever the browser sends", async () => {
    const filtered: ReportDefinition = { ...definition, pages: definition.pages.map((item) => (item.id === page.id ? { ...item, filters: [west] } : item)) };
    const { json } = await call(people.owner.session, "POST", "reports", { name: "West only", dataSourceId: null });
    await call(people.owner.session, "PUT", "reports/[id]", { revision: 1, name: "West only", definition: filtered }, json.id);
    await call(people.owner.session, "PUT", "reports/[id]/shares", { everyone: "view", shares: [] }, json.id);

    const changed = definition.measures.map((item) => ({ ...item, formula: "COUNT(customers)" }));
    const body = spec({ measures: changed, source: { ...source(), reportId: json.id } });
    const mine = await ask(body);
    const total = (rows: unknown[][]) => rows.reduce((sum, row) => sum + Number(row.at(-1)), 0);
    const westOnly = await ask(spec({ source: BUILT_IN, filters: [west] }), people.owner.session);
    const all = await ask(spec({ source: BUILT_IN }), people.owner.session);
    expect(mine.status).toBe(200);
    expect(total(mine.json.rows)).toBeCloseTo(total(westOnly.json.rows), 2);
    expect(total(mine.json.rows)).not.toBeCloseTo(total(all.json.rows), 2);

    // And against SQL written by hand, for the revenue of the West.
    const card: Visual = { ...visual, id: "card", type: "card", category: [], series: [], values: [revenue], filters: [] };
    const withCard = { ...filtered, pages: filtered.pages.map((item) => (item.id === page.id ? { ...item, visuals: [...item.visuals, card] } : item)) };
    await call(people.owner.session, "PUT", "reports/[id]", { revision: 2, name: "West only", definition: withCard }, json.id);
    const one = await ask(spec({ dimensions: [], values: [revenue], source: { reportId: json.id, pageId: page.id, visualId: "card" } }));
    const [hand] = await dataSql()`
      select sum(i.quantity * i.unit_price * (1 - i.discount))::float8 as revenue from sales.order_items i
      join sales.orders o on o.id = i.order_id join sales.customers c on c.id = o.customer_id
      join sales.regions r on r.id = c.region_id where r.region = 'West' `;
    expect(Number(one.json.rows[0][0])).toBeCloseTo(Number(hand!.revenue), 2);
  });

  it("always gets the saved groups of filters, and can't send its own", async () => {
    const online: Filter = { field: { table: "sales.channels", column: "channel" }, test: { op: "in", values: ["Online"] } };
    const unfinished: Filter = { field: online.field, test: { op: "in", values: [] } };
    const card: Visual = { ...visual, id: "card", type: "card", category: [], series: [], values: [revenue], filters: [{ any: [west, online, unfinished] }] };
    const own: ReportDefinition = { ...definition, pages: [{ ...page, filters: [], visuals: [...page.visuals, card] }] };
    const { json } = await call(people.owner.session, "POST", "reports", { name: "Either", dataSourceId: null });
    expect((await call(people.owner.session, "PUT", "reports/[id]", { revision: 1, name: "Either", definition: own }, json.id)).status).toBe(200);
    await call(people.owner.session, "PUT", "reports/[id]/shares", { everyone: "view", shares: [] }, json.id);
    const part = (filters: object[]) => ask(spec({ dimensions: [], values: [revenue], filters, source: { reportId: json.id, pageId: page.id, visualId: "card" } }));
    const [hand] = await dataSql()`
      select sum(i.quantity * i.unit_price * (1 - i.discount))::float8 as revenue from sales.order_items i
      join sales.orders o on o.id = i.order_id join sales.channels h on h.id = o.channel_id join sales.customers c on c.id = o.customer_id
      join sales.regions r on r.id = c.region_id where r.region = 'West' or h.channel = 'Online' `;
    // Left out, or sent along as the designer does.
    for (const filters of [[], [{ any: [west, online] }]]) {
      const { status, json: answer } = await part(filters);
      expect(status).toBe(200);
      expect(Number(answer.rows[0][0])).toBeCloseTo(Number(hand!.revenue), 2);
    }
    for (const any of [[west], [], [{ field: { table: "sales.customers", column: "name" }, test: { op: "contains", text: "a" } }]]) expect((await part([{ any }])).status).toBe(403);
  });

  it("gets the data of the report's own database, without learning which one that is", async () => {
    const reader = new URL(env().DATA_DATABASE_URL!);
    const added = await call(people.admin.session, "POST", "data-sources", {
      engine: "postgres", name: "Help desk", host: reader.hostname, port: reader.port, database: "sample_support", tls: "off",
      username: decodeURIComponent(reader.username), password: decodeURIComponent(reader.password),
    });
    expect(added.status).toBe(200);
    const { json } = await call(people.owner.session, "POST", "reports", { name: "Tickets", dataSourceId: added.json.id });
    const tickets: Visual = {
      ...visual, id: "tickets", type: "bar", series: [], filters: [],
      category: [{ table: "support.tickets", column: "priority" }], values: [{ type: "column", table: "support.tickets", column: "*", agg: "count" }],
    };
    const own: ReportDefinition = { version: 1, measures: [], pages: [{ id: "one", name: "One", filters: [], visuals: [tickets] }] };
    expect((await call(people.owner.session, "PUT", "reports/[id]", { revision: 1, name: "Tickets", definition: own }, json.id)).status).toBe(200);
    await call(people.owner.session, "PUT", "reports/[id]/shares", { everyone: "view", shares: [] }, json.id);

    const body = { dimensions: tickets.category, values: tickets.values, filters: [], measures: [], sort: "category", limit: 10 };
    const mine = await ask({ ...body, source: { reportId: json.id, pageId: "one", visualId: "tickets" } });
    const hand = await (await openSource(added.json.id)).read("select priority, count(*)::int from support.tickets group by 1 order by 1");
    expect(mine.status).toBe(200);
    expect(mine.json.rows.map(([name, n]: unknown[]) => [name, Number(n)])).toEqual(hand);
    expect(mine.json).toMatchObject({ sql: "", params: [] });
    expect((await ask({ ...body, source: { dataSourceId: added.json.id } })).status).toBe(403);

    const listed = async (name: "viewer" | "owner") =>
      (await listReports({ ...people[name], name, email: "", role: name === "viewer" ? "viewer" : "builder" })).find((item) => item.id === json.id);
    expect((await listed("viewer"))!.dataSource).toBeUndefined();
    expect((await listed("owner"))!.dataSource).toBe("Help desk");
  });
});

describe("a person with a row rule", () => {
  const rule = { dataSourceId: null, table: west.field.table, column: west.field.column, values: ["West"], openTables: [] };
  const revenue = { type: "measure" as const, id: "revenue" };
  const page = definition.pages.find((item) => item.visuals.some((visual) => visual.type === "card" && visual.values.some((value) => value.type === "measure" && value.id === "revenue")))!;
  const card = page.visuals.find((visual) => visual.type === "card" && visual.values.some((value) => value.type === "measure" && value.id === "revenue"))!;
  const total = async (name: keyof typeof people, source: object) => {
    const { status, json } = await call(people[name].session, "POST", "query", { dimensions: [], values: [revenue], filters: [], measures: definition.measures, sort: "category", limit: 1, source });
    expect(status).toBe(200);
    return Number(json.rows[0][0]);
  };
  const byHand = async (region: string) => {
    const [row] = await dataSql()`
      select sum(i.quantity * i.unit_price * (1 - i.discount))::float8 as revenue from sales.order_items i
      join sales.orders o on o.id = i.order_id join sales.customers c on c.id = o.customer_id
      join sales.regions r on r.id = c.region_id where r.region = ${region}`;
    return Number(row!.revenue);
  };

  it("only gets their rows through the routes, as a viewer and as a builder, until the rule is gone", async () => {
    const shared = { reportId: report, pageId: page.id, visualId: card.id };
    const asked = [["viewer", shared], ["reader", BUILT_IN]] as const;
    const everything = await total("owner", BUILT_IN);
    for (const [name, source] of asked) {
      expect(await total(name, source)).toBeCloseTo(everything, 2);
      const added = await call(people.admin.session, "POST", "row-rules", { ...rule, userId: people[name].id });
      expect(added.status).toBe(200);
      expect(await total(name, source)).toBeCloseTo(await byHand("West"), 2);
      expect(await total("owner", BUILT_IN)).toBeCloseTo(everything, 2);
      expect((await call(people.admin.session, "PUT", "row-rules/[id]", { values: ["North"], openTables: [] }, added.json.id)).status).toBe(200);
      expect(await total(name, source)).toBeCloseTo(await byHand("North"), 2);
      expect((await call(people.admin.session, "DELETE", "row-rules/[id]", undefined, added.json.id)).status).toBe(200);
      expect(await total(name, source)).toBeCloseTo(everything, 2);
      expect((await call(people.admin.session, "DELETE", "row-rules/[id]", undefined, added.json.id)).status).toBe(404);
    }
  });

  it("explains a change from their rows only", async () => {
    const date = { table: "sales.calendar", column: "date", grain: "month" };
    const months = await call(people.owner.session, "POST", "query", { dimensions: [date], values: [revenue], filters: [], measures: definition.measures, sort: "category", limit: 1000, source: BUILT_IN });
    const period = months.json.rows.at(-1)[0] as string;
    const added = await call(people.admin.session, "POST", "row-rules", { ...rule, userId: people.reader.id });
    const { status, json } = await call(people.reader.session, "POST", "explain", { value: revenue, field: date, period, filters: [], measures: definition.measures, source: BUILT_IN });
    await call(people.admin.session, "DELETE", "row-rules/[id]", undefined, added.json.id);
    const [hand] = await dataSql()`
      select sum(i.quantity * i.unit_price * (1 - i.discount))::float8 as revenue from sales.order_items i
      join sales.orders o on o.id = i.order_id join sales.customers c on c.id = o.customer_id
      join sales.regions r on r.id = c.region_id where r.region = 'West' and date_trunc('month', o.order_date) = ${period}::date`;
    expect(status).toBe(200);
    expect(json.current).toBeCloseTo(Number(hand!.revenue), 2);
    expect(json.drivers.map((driver: { field: { column: string } }) => driver.field.column)).not.toContain("region");
  });
});

describe("accounts", () => {
  const email = "guess@example.test";

  it("takes an invitation once, and only stores hashes", async () => {
    const secret = secretIn(await invite({ email, name: "Guess", role: "viewer" }, by));
    const session = await redeemLink(secret, PASSWORD);
    await expect(redeemLink(secret, PASSWORD)).rejects.toThrow("used");
    const stored = JSON.stringify([await appDb().select().from(sessions), await appDb().select().from(users), await appDb().select().from(accountLinks)]);
    for (const text of [session, secret, PASSWORD]) expect(stored).not.toContain(text);
  });

  it("refuses a link that has run out, and replaces old links", async () => {
    const { id } = people.stranger;
    const first = secretIn(await newLink(id, by));
    const second = secretIn(await newLink(id, by));
    expect(await personForLink(first)).toBeUndefined();
    expect(await personForLink(second)).toBeDefined();
    await appDb().update(accountLinks).set({ expiresAt: new Date(0) }).where(eq(accountLinks.userId, id));
    await expect(redeemLink(second, PASSWORD)).rejects.toThrow("run out");
  });

  it("changing a password ends the other sessions", async () => {
    const [one, two] = [await signIn(email, PASSWORD), await signIn(email, PASSWORD)];
    const person = (await personForSession(one))!;
    await expect(changePassword(person, one, "wrong", "a different lamp entirely")).rejects.toThrow("wrong");
    await changePassword(person, one, PASSWORD, "a different lamp entirely");
    expect(await personForSession(one)).toBeDefined();
    expect(await personForSession(two)).toBeUndefined();
  });

  it("stops guessing, even when the tries come together", async () => {
    const answers = await Promise.all(Array.from({ length: 16 }, () => signIn(email, "wrong").catch((error: { status: number }) => error.status)));
    expect(answers.filter((status) => status === 401).length).toBeLessThanOrEqual(10);
    await expect(signIn(email, "a different lamp entirely")).rejects.toMatchObject({ status: 429 });
    await expect(signIn("nobody@example.test", "wrong")).rejects.toMatchObject({ status: 401 });
  });

  it("turning an account off takes effect at once, and its reports can be taken over", async () => {
    await expect(takeOverReports(people.owner.id, { ...by, id: people.admin.id })).rejects.toThrow("turned-off");
    await changePerson(people.owner.id, { disabled: true }, by);
    expect((await call(people.owner.session, "POST", "reports", { name: "No", dataSourceId: null })).status).toBe(401);
    await expect(signIn("owner@example.test", PASSWORD)).rejects.toMatchObject({ status: 401 });
    await takeOverReports(people.owner.id, { ...by, id: people.admin.id });
    expect((await call(people.admin.session, "GET", "reports/[id]/shares", undefined, report)).status).toBe(200);
  });

  it("always keeps one administrator", async () => {
    await expect(changePerson(people.admin.id, { role: "viewer" }, by)).rejects.toThrow("at least one");
    await expect(changePerson(people.admin.id, { disabled: true }, by)).rejects.toThrow("at least one");
    expect(await administratorLink({ email: "second@example.test", name: "Second" })).toBeUndefined();
    expect(await administratorLink({ email: "viewer@example.test", name: "Viewer" })).toBeUndefined();
    expect(await administratorLink({ email: "admin@example.test" })).toContain("http://localhost:3300/welcome/");
  });
});
