import { readFileSync } from "node:fs";

import { eq } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { env } from "@/config/env";
import { appDb, closeConnections, dataSql } from "@/db";
import { users } from "@/db/schema";
import { signedIn } from "@/http/json";
import type { Person } from "@/modules/accounts/sign-in";

const person: Person = { id: "00000000-0000-4000-8000-000000000000", name: "Ada", email: "ada@example.test", role: "admin" };
const SECRET = "secret-value";

/** Runs a route that fails this way, and returns its answer and what was logged under its code. */
async function fail(handle: () => Promise<unknown>) {
  const request = new Request(`http://localhost:3300/api/things?q=${SECRET}`);
  const response = await signedIn(request, handle, async () => person);
  const { error } = (await response.json()) as { error: string };
  const code = /code: ([0-9a-f]{8})$/.exec(error)![1]!;
  const entry = readFileSync(env().ERROR_LOG, "utf8").split("\n\n").find((item) => item.includes(`[${code}]`))!;
  return { status: response.status, error, entry };
}

const terminal = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  await appDb().insert(users).values({ name: "Taken", email: `${SECRET}@example.test`, role: "viewer" });
});
afterAll(closeConnections);

describe("an unexpected error", () => {
  it("can be found by the code the person sees", async () => {
    const { status, error, entry } = await fail(async () => { throw new Error("the cause"); });
    expect(status).toBe(500);
    expect(error).not.toContain("the cause");
    expect(entry).toContain("GET /api/things\nError: the cause\n");
  });

  it.each([
    ["a value the database refuses", "22P02", () => appDb().select().from(users).where(eq(users.id, SECRET))],
    ["a row that is already there", "23505", () => appDb().insert(users).values({ name: SECRET, email: `${SECRET}@example.test`, role: "viewer" })],
    ["a query on the data", "22P02", () => dataSql().unsafe("select $1::text::int", [SECRET])],
  ])("is logged without its values: %s", async (_name, code, query) => {
    terminal.mockClear();
    const { error, entry } = await fail(async () => query());
    expect(entry).toContain(`PostgresError ${code}`);
    expect(entry).toMatch(/Query: (select|insert)/);
    for (const text of [error, entry, JSON.stringify(terminal.mock.calls)]) expect(text).not.toContain(SECRET);
  });

  it("says when a database can't be reached", async () => {
    const nowhere = postgres("postgres://nobody:x@127.0.0.1:1/none", { max: 1, connect_timeout: 2 });
    const { error, entry } = await fail(async () => nowhere`select 1`);
    expect(error).toContain("can't reach a database");
    expect(entry).toContain("connect ECONNREFUSED 127.0.0.1:1");
    await nowhere.end();
  });

  it("still answers when the log can't be written", async () => {
    const file = env().ERROR_LOG;
    try {
      env().ERROR_LOG = "package.json/errors.log";
      const response = await signedIn(new Request("http://localhost:3300/api/things"), async () => { throw new Error("the cause"); }, async () => person);
      expect(response.status).toBe(500);
      expect(terminal.mock.lastCall![0]).toContain("isn't in the log file");
    } finally {
      env().ERROR_LOG = file;
    }
  });
});
