import { describe, expect, it } from "vitest";

import { reachedAt } from "./env";

const APP = "postgres://auralith:p%40ss@127.0.0.1:5435/auralith_reports";

describe("reaching the databases from a container", () => {
  it("moves both addresses when they are on the same server, and keeps the rest", () => {
    expect(reachedAt("postgres:5432", { APP_DATABASE_URL: APP, DATA_DATABASE_URL: "postgres://reader:x@127.0.0.1:5435/sample_sales" })).toEqual({
      APP_DATABASE_URL: "postgres://auralith:p%40ss@postgres:5432/auralith_reports",
      DATA_DATABASE_URL: "postgres://reader:x@postgres:5432/sample_sales",
    });
  });

  it("leaves your own database where it is", () => {
    const own = "postgresql://reader:x@db.example.test:5432/shop?sslmode=require";
    expect(reachedAt("postgres:5432", { APP_DATABASE_URL: APP, DATA_DATABASE_URL: own }).DATA_DATABASE_URL).toBe(own);
  });

  it("works without a database to report on", () => {
    expect(reachedAt("postgres:5432", { APP_DATABASE_URL: APP })).toEqual({ APP_DATABASE_URL: "postgres://auralith:p%40ss@postgres:5432/auralith_reports" });
  });

  it("tells two servers on this computer apart by their port", () => {
    const own = "postgres://reader:x@127.0.0.1:5432/shop";
    expect(reachedAt("postgres:5432", { APP_DATABASE_URL: APP, DATA_DATABASE_URL: own }).DATA_DATABASE_URL).toBe(own);
  });
});
