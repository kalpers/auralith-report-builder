import { describe, expect, it } from "vitest";

import type { Model } from "@/modules/model/types";
import { sampleMeasures } from "@/modules/reports/sample";

import { fieldChoices, likeliest, MOST_CHOICES } from "./field-choices";

const column = (name: string, rest = {}) => ({ name, label: name.replaceAll("_", " "), type: "text" as const, isKey: false, ...rest });
const table = (name: string, columns: ReturnType<typeof column>[], rest = {}) => ({ key: `s.${name}`, schema: "s", name, label: name, columns, ...rest });
const model: Model = {
  tables: [
    table("Customers", [column("id", { isKey: true }), column("region"), column("secret", { hidden: true })]),
    table("Orders", [column("ship_region", { description: "Where it was delivered" }), column("total")]),
    table("Internal", [column("region")], { hidden: true }),
  ],
  relationships: [],
};
const names = (search: string, measures?: typeof sampleMeasures) => fieldChoices(model, measures, search).groups.map((group) => [group.name, ...group.choices.map((choice) => choice.label)]);

describe("the fields to choose from", () => {
  it("leaves out hidden ones, and ID fields until someone searches", () => {
    expect(names("")).toEqual([["Customers", "region"], ["Orders", "ship region", "total"]]);
    expect(names("customers")).toEqual([["Customers", "id", "region"]]);
    expect(names("secret")).toEqual([]);
  });

  it("finds words in any order, in names, tables and descriptions", () => {
    expect(names("region ord")).toEqual([["Orders", "ship region"]]);
    expect(names("DELIVERED")).toEqual([["Orders", "ship region"]]);
  });

  it("offers measures and row counts only where a value goes", () => {
    expect(names("revenue", sampleMeasures)[0]).toEqual(["Measures", "Revenue", "Revenue per marketing dollar"]);
    expect(names("rows orders", sampleMeasures)).toEqual([["Orders", "Number of rows"]]);
    expect(names("rows")).toEqual([]);
  });

  it("starts on the exact name, or else on the first that isn't an ID", () => {
    const start = (search: string) => {
      const all = fieldChoices(model, undefined, search).groups.flatMap((group) => group.choices);
      return all[likeliest(all, search)]?.label;
    };
    expect(["customers", "ID", "region", "ship", "nothing"].map(start)).toEqual(["region", "id", "region", "ship region", undefined]);
  });

  it("stops at a number that can be drawn, and says so", () => {
    const wide = { ...model, tables: [table("A", Array.from({ length: 150 }, (_, i) => column(`a${i}`))), table("B", Array.from({ length: 150 }, (_, i) => column(`b${i}`)))] };
    const { groups, more } = fieldChoices(wide, undefined, "");
    expect([groups.reduce((sum, group) => sum + group.choices.length, 0), more]).toEqual([MOST_CHOICES, true]);
    expect(fieldChoices(wide, undefined, "b149")).toMatchObject({ groups: [{ name: "B", choices: [{ label: "b149" }] }], more: false });
  });
});
