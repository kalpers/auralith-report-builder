import { describe, expect, it } from "vitest";

import type { Model } from "@/modules/model/types";

import { toCsv } from "./format";

const column = (name: string, type: "text" | "date") => ({ name, label: name, type, isKey: false });
const model = {
  tables: [{ key: "s.t", schema: "s", name: "t", label: "T", columns: [column("region", "text"), column("date", "date")] }],
  relationships: [],
} as unknown as Model;

const region = { table: "s.t", column: "region" };
const month = { table: "s.t", column: "date", grain: "month" as const };

describe("CSV", () => {
  it("formats values like the screen, keeping cents and minus signs", () => {
    const text = toCsv(model, { header: ["Month", "Revenue", "Margin", "Orders"], dimensions: [month], formats: ["usd", "percent", "number"] }, [
      ["2026-11-01", 1234567.891, 0.44127, 32000],
      ["2026-12-01", -5, -0.1, null],
    ]);
    expect(text.split("\r\n")).toEqual([
      "Month,Revenue,Margin,Orders",
      'Nov 2026,"$1,234,567.89",44.13%,"32,000"',
      "Dec 2026,-$5.00,-10%,",
    ]);
  });

  it("stops text from the data running as a formula", () => {
    const text = toCsv(model, { header: ["Region"], dimensions: [region], formats: [] }, [["=HYPERLINK(1)"], ["a, b"], [null]]);
    expect(text.split("\r\n")).toEqual(["Region", "'=HYPERLINK(1)", '"a, b"', "(Blank)"]);
  });
});
