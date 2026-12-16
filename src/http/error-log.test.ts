import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { appendToLog, describeError, isUnreachable } from "./error-log";

const folder = mkdtempSync(join(tmpdir(), "auralith-log-"));
afterAll(() => rmSync(folder, { recursive: true }));

describe("describing an error", () => {
  it("says what happened, where, and what caused it", () => {
    const text = describeError(new TypeError("outer", { cause: new Error("inner") }));
    expect(text).toMatch(/^TypeError: outer\n {2}at .*error-log\.test/);
    expect(text).toContain("\nCaused by Error: inner\n");
  });

  it("copes with anything that can be thrown, without showing it", () => {
    for (const thrown of ["secret", undefined, null, { secret: 1 }]) expect(describeError(thrown)).not.toContain("secret");
    const loop = new Error("loop");
    loop.cause = loop;
    expect(describeError(loop).match(/loop/g)!.length).toBeLessThan(10);
  });
});

describe("the log file", () => {
  it("makes its folder, and keeps one older file", () => {
    const file = join(folder, "new", "errors.log");
    for (const entry of ["first", "second", "third", "fourth"]) appendToLog(file, entry, 10);
    expect(readFileSync(file, "utf8")).toBe("thirdfourth");
    expect(readFileSync(`${file}.old`, "utf8")).toBe("firstsecond");
  });
});

it("tells a database that can't be reached from a query that failed", () => {
  const withCode = (code: string) => new Error("failed", { cause: Object.assign(new Error("x"), { code }) });
  for (const code of ["ECONNREFUSED", "CONNECT_TIMEOUT", "28P01", "57P03"]) expect(isUnreachable(withCode(code)), code).toBe(true);
  for (const code of ["23505", "42P01", "57014"]) expect(isUnreachable(withCode(code)), code).toBe(false);
});
