import { randomUUID } from "node:crypto";

import { loadEnvConfig } from "@next/env";
import { afterAll, describe, expect, it, vi } from "vitest";

import { appDb, closeConnections, dataSql } from "@/db";
import { reports, users } from "@/db/schema";
import { loadModel } from "@/http/load-model";
import { runQuery } from "@/modules/query/run";
import { createReport, listReports } from "@/modules/reports/store";
import { addSource, builtInName, openSource, removeSource, sourceChoices } from "@/modules/sources/sources";

/** The settings are read on first use, so this comes before it: PostgreSQL only stores the reports. */
const reader = new URL(loadEnvConfig(process.cwd()).combinedEnv.DATA_DATABASE_URL!);
vi.stubEnv("DATA_DATABASE_URL", "");

const by = { name: "Ada", email: "ada@example.test" };
afterAll(closeConnections);

describe("without a database in .env", () => {
  it("only reports on the databases that were added", async () => {
    expect(builtInName()).toBeUndefined();
    expect(await sourceChoices()).toEqual([]);
    const [user] = await appDb().insert(users).values({ email: `${randomUUID()}@example.test`, name: "Bo", role: "builder" }).returning();
    const person = user!;
    await expect(createReport(person, "Nowhere", null)).rejects.toThrow("Choose the database");

    const { id } = await addSource({
      engine: "postgres", name: "Added", host: reader.hostname, port: Number(reader.port), database: reader.pathname.slice(1), tls: "off",
      username: decodeURIComponent(reader.username), password: decodeURIComponent(reader.password),
    }, by);
    expect(await sourceChoices()).toEqual([{ id, name: "Added" }]);
    const report = await createReport(person, "Somewhere", id);
    expect(await listReports(person)).toMatchObject([{ id: report, dataSource: "Added" }]);
    const { rows } = await runQuery(person, id, {
      dimensions: [], values: [{ type: "column", table: "sales.marketing_spend", column: "amount", agg: "sum" }], filters: [], measures: [], sort: "category", limit: 10,
    });
    const [hand] = await (await openSource(id)).read("select sum(amount)::float8 from sales.marketing_spend");
    expect(Number(rows[0]![0])).toBeCloseTo(Number(hand![0]), 2);

    await appDb().delete(reports);
    await removeSource(id, by);
  });

  it("keeps older reports, and says what they need", async () => {
    await expect(openSource(null)).rejects.toThrow("no longer there");
    expect((await loadModel(null, "/reports/[id]")).problem).toContain("DATA_DATABASE_URL");
    expect(() => dataSql()).toThrow();
  });
});
