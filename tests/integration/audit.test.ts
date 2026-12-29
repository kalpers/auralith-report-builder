import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections } from "@/db";
import { auditLog, users } from "@/db/schema";
import { requireStorage } from "@/db/storage-version";
import { signedIn } from "@/http/json";
import { administratorLink, changePerson, invite, newLink, takeOverReports } from "@/modules/accounts/people";
import { changePassword, personForSession, redeemLink, signIn, type Person } from "@/modules/accounts/sign-in";
import { listActivity, PAGE_SIZE, record } from "@/modules/audit/log";
import { createReport, deleteReport, setSharing } from "@/modules/reports/store";
import { addLink, listLinks, removeLink } from "@/modules/sources/links";
import { saveNames } from "@/modules/sources/names";
import { addRule, changeRule, removeRule } from "@/modules/sources/row-rules";
import { addSource, changeSource, removeSource } from "@/modules/sources/sources";

const PASSWORD = "wooden lamp by the sea";
const secretIn = (link: string) => link.split("/").at(-1)!;
const entries = () => appDb().select({ kind: auditLog.kind, by: auditLog.actorEmail, summary: auditLog.summary }).from(auditLog).orderBy(asc(auditLog.at), asc(auditLog.id));
const summaries = async () => (await entries()).map((entry) => entry.summary);

let ada: Person;
let bo: Person;

/** Every secret that was made or typed, to check that none is in the log. */
const secrets = [PASSWORD];

async function join(link: string) {
  secrets.push(secretIn(link));
  const session = await redeemLink(secretIn(link), PASSWORD);
  secrets.push(session);
  return (await personForSession(session))!;
}

beforeAll(async () => {
  ada = await join((await administratorLink({ email: "ada@example.test", name: "Ada" }))!);
  bo = await join(await invite({ email: "bo@example.test", name: "Bo", role: "builder" }, ada));
});
beforeEach(async () => { await appDb().delete(auditLog); });
afterAll(closeConnections);

describe("what is recorded", () => {
  it("accounts: invitations, links, roles and turning off", async () => {
    const link = await invite({ email: "cy@example.test", name: "Cy", role: "viewer" }, ada);
    const cy = await join(link);
    await newLink(cy.id, ada);
    await changePerson(cy.id, { role: "builder" }, ada);
    await changePerson(cy.id, { role: "builder" }, ada);
    await createReport({ ...cy, role: "builder" }, "Cy's secret plan", null);
    await changePerson(cy.id, { disabled: true }, ada);
    await takeOverReports(cy.id, ada);
    await changePerson(cy.id, { disabled: false }, ada);
    await administratorLink({ email: ada.email });
    expect(await entries()).toEqual([
      { kind: "people", by: ada.email, summary: "Invited Cy (cy@example.test) as Viewer." },
      { kind: "sign-in", by: cy.email, summary: "Chose a password with their link, and signed in." },
      { kind: "people", by: ada.email, summary: "Made a new password link for Cy (cy@example.test)." },
      // Setting the role they already had isn't a change.
      { kind: "people", by: ada.email, summary: "Changed the role of Cy (cy@example.test) from Viewer to Builder." },
      { kind: "people", by: ada.email, summary: "Turned off the account of Cy (cy@example.test)." },
      { kind: "reports", by: ada.email, summary: "Became the owner of all reports of Cy (cy@example.test) (1)." },
      { kind: "people", by: ada.email, summary: "Turned on the account of Cy (cy@example.test)." },
      { kind: "people", by: null, summary: "Made a new password link for Ada (ada@example.test)." },
    ]);
  });

  it("signing in, and wrong passwords, but not what was typed as an unknown address", async () => {
    const session = await signIn(bo.email, PASSWORD);
    secrets.push(session, "a wrong guess");
    await expect(signIn(bo.email, "a wrong guess")).rejects.toThrow("wrong");
    await expect(signIn("my password by mistake", "a wrong guess")).rejects.toThrow("wrong");
    await vi.waitFor(async () => expect(await summaries()).toHaveLength(2));
    await changePassword(bo, session, PASSWORD, "another lamp by the sea");
    await changePassword(bo, session, "another lamp by the sea", PASSWORD);
    secrets.push("another lamp by the sea");
    expect(await entries()).toEqual([
      { kind: "sign-in", by: bo.email, summary: "Signed in." },
      { kind: "sign-in", by: null, summary: "Typed a wrong password for Bo (bo@example.test)." },
      { kind: "sign-in", by: bo.email, summary: "Changed their password." },
      { kind: "sign-in", by: bo.email, summary: "Changed their password." },
    ]);
  });

  it("sharing, without giving away private reports", async () => {
    const id = await createReport(bo, "Salaries", null);
    await setSharing(bo, id, { everyone: "none", shares: [] });
    await deleteReport(bo, id);
    const shared = await createReport(bo, "Plan", null);
    await setSharing(bo, shared, { everyone: "none", shares: [{ userId: ada.id, canEdit: false }] });
    await setSharing(bo, shared, { everyone: "view", shares: [{ userId: ada.id, canEdit: true }] });
    await setSharing(bo, shared, { everyone: "view", shares: [] });
    await deleteReport(bo, shared);
    expect(await entries()).toEqual([
      "Deleted a private report.",
      'Changed who can open "Plan": may view it: Ada (ada@example.test).',
      'Changed who can open "Plan": everyone may view it; may edit it: Ada (ada@example.test).',
      'Changed who can open "Plan": no longer on its list: Ada (ada@example.test).',
      'Deleted the shared report "Plan".',
    ].map((summary) => ({ kind: "reports", by: bo.email, summary })));
  });

  it("databases, links, names and row rules, without passwords", async () => {
    const reader = new URL(env().DATA_DATABASE_URL!);
    const password = decodeURIComponent(reader.password);
    secrets.push(password);
    const login = { engine: "postgres" as const, name: "Help", host: reader.hostname, port: Number(reader.port), database: "sample_support", username: decodeURIComponent(reader.username), tls: "off" as const };
    const { id } = await addSource({ ...login, password }, ada);
    await expect(addSource({ ...login, password }, ada)).rejects.toThrow("already");
    await changeSource(id, { ...login, password: "" }, ada);
    await changeSource(id, { ...login, name: "Help desk", password, keepMinutes: 15 }, ada);
    await addLink({ dataSourceId: id, from: "support.tickets", to: "support.departments", columns: [["topic", "topic"]], ignoreEmpty: true }, ada);
    await removeLink((await listLinks(id))[0]!.id, ada);
    await saveNames({ dataSourceId: id, fields: [{ table: "support.tickets", column: "priority", label: "Urgency", description: "", hidden: false }, { table: "support.departments", column: null, label: "", description: "", hidden: true }] }, ada);
    const rule = await addRule({ dataSourceId: id, userId: bo.id, table: "support.tickets", column: "priority", values: ["High", null], openTables: ["support.departments"] }, ada);
    await changeRule(rule.id, { values: ["Low", null], openTables: [] }, ada);
    await changeRule(rule.id, { values: [null, "Low"], openTables: [] }, ada);
    await removeRule(rule.id, ada);
    await removeSource(id, ada);
    const place = `sample_support at ${login.host}:${login.port}, as the user ${login.username}`;
    expect(await summaries()).toEqual([
      `Added the PostgreSQL database "Help": ${place}.`,
      'Changed the database "Help": name from Help to Help desk, minutes to keep answers from 5 to 15, password typed again.',
      'Added a table link from support.tickets to support.departments in "Help desk", where topic = topic, ignoring empty text.',
      'Removed the table link from support.tickets to support.departments in "Help desk", where topic = topic, ignoring empty text.',
      `Changed field names in "Help desk": support.tickets.priority ("Urgency"), support.departments (the database's own name, hidden).`,
      'Limited Bo (bo@example.test) in "Help desk" to rows where support.tickets.priority is High, (blank). Shown in full: support.departments.',
      'Changed the rule for Bo (bo@example.test) on support.tickets.priority in "Help desk": now also sees Low; no longer sees High; no longer shown in full: support.departments.',
      'Removed the rule for Bo (bo@example.test) on support.tickets.priority in "Help desk". It limited them to (blank), Low.',
      'Removed the database "Help desk", with its table links, field names and row rules.',
    ]);
  });

  it("nothing when the change is refused, and no change when it can't be recorded", async () => {
    await expect(changePerson(ada.id, { role: "viewer" }, ada)).rejects.toThrow("at least one");
    expect(await entries()).toEqual([]);
    const nobody = { name: null as unknown as string };
    await expect(changePerson(bo.id, { role: "viewer" }, nobody)).rejects.toThrow();
    const [after] = await appDb().select({ role: users.role }).from(users).where(eq(users.id, bo.id));
    expect(after!.role).toBe("builder");
  });
});

describe("the list", () => {
  it("goes back page by page, also through entries of the same moment", async () => {
    await appDb().insert(auditLog).values(Array.from({ length: PAGE_SIZE + 5 }, (_, i) => ({ kind: "people" as const, actor: "Ada", summary: `Entry ${i}` })));
    const first = await listActivity({});
    expect(first).toMatchObject({ more: true });
    const second = await listActivity({ before: first.entries.at(-1)!.id });
    expect(second.more).toBe(false);
    expect(new Set([...first.entries, ...second.entries].map((entry) => entry.summary)).size).toBe(PAGE_SIZE + 5);
  });

  it("finds words as they are typed, in who did it and what they did", async () => {
    await record(appDb(), ada, "people", "Invited 100% Wool (wool@example.test) as Viewer.");
    await record(appDb(), bo, "reports", "Deleted a private report.");
    const found = async (search: Parameters<typeof listActivity>[0]) => (await listActivity(search)).entries.map((entry) => entry.actor);
    expect(await found({ text: "0% wool" })).toEqual(["Ada"]);
    expect(await found({ text: "BO@EXAMPLE" })).toEqual(["Bo"]);
    expect(await found({ text: "%" })).toEqual(["Ada"]);
    expect(await found({ text: "example.test", kind: "reports" })).toEqual(["Bo"]);
  });
});

it("never holds a password, a link or a session", async () => {
  const link = await newLink(bo.id, ada);
  secrets.push(secretIn(link), await signIn(ada.email, PASSWORD));
  const text = JSON.stringify(await entries());
  for (const secret of secrets) expect(text).not.toContain(secret);
});

describe("report storage from an older version", () => {
  const asked = globalThis as unknown as { auralithStorage?: number };
  const call = async () => {
    const response = await signedIn(new Request("http://localhost:3300/api/things"), async () => ({ fine: true }), async () => ada);
    return { status: response.status, json: (await response.json()) as object };
  };

  it("says to run db:setup, and carries on once that is done", async () => {
    await appDb().execute(sql`update drizzle.__drizzle_migrations set created_at = created_at - 1 where created_at = (select max(created_at) from drizzle.__drizzle_migrations)`);
    asked.auralithStorage = undefined;
    try {
      expect(await call()).toEqual({ status: 400, json: { error: expect.stringContaining("npm run db:setup") } });
      await expect(requireStorage()).rejects.toMatchObject({ digest: "storage-outdated" });
    } finally {
      await appDb().execute(sql`update drizzle.__drizzle_migrations set created_at = created_at + 1 where created_at = (select max(created_at) from drizzle.__drizzle_migrations)`);
    }
    expect(await call()).toEqual({ status: 200, json: { fine: true } });
  });

  it("says the same when it was never set up", async () => {
    await appDb().execute(sql`alter schema drizzle rename to drizzle_away`);
    asked.auralithStorage = undefined;
    try {
      await expect(requireStorage()).rejects.toThrow("db:setup");
    } finally {
      await appDb().execute(sql`alter schema drizzle_away rename to drizzle`);
    }
  });
});
