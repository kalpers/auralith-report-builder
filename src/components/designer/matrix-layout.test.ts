import { describe, expect, it } from "vitest";

import { newVisual } from "@/modules/reports/build";
import type { QuerySpec } from "@/modules/reports/definition";

import { byPath, columnHeadings, matrixPaths, matrixQuestions, nestedLines, pathKey, sortByValue } from "./matrix-layout";

const field = (column: string) => ({ table: "s.t", column });
const [a, b, c, top] = ["a", "b", "c", "top"].map(field) as [ReturnType<typeof field>, ReturnType<typeof field>, ReturnType<typeof field>, ReturnType<typeof field>];
const value = { type: "column", table: "s.t", column: "n", agg: "avg" } as const;
const spec: QuerySpec = { dimensions: [], values: [value], filters: [], measures: [], sort: "category", limit: 3000 };
const asked = (visual: Parameters<typeof matrixQuestions>[0]) => {
  const { columnTotals, rowTotals, grandTotal, groups } = matrixQuestions(visual, spec);
  const names = (question?: QuerySpec) => question?.dimensions.map((dimension) => dimension.column).join();
  return [names(columnTotals), names(rowTotals), names(grandTotal), ...groups.map(({ cells, totals }) => [names(cells), names(totals)])];
};

describe("what a matrix asks", () => {
  const nested = { ...newVisual("matrix", { x: 0, y: 0 }), category: [a, b, c], series: [top], values: [value] };
  const pivot = { ...nested, layout: "flat" as const };

  it("asks the database for each subtotal", () => {
    expect(asked(nested)).toEqual(["top", "a,b,c", "", ["a,top", "a"], ["a,b,top", "a,b"]]);
    expect(asked({ ...nested, series: [] })).toEqual([undefined, undefined, "", ["a", undefined], ["a,b", undefined]]);
  });

  it("asks a pivot table only for what it shows", () => {
    expect(asked(pivot)).toEqual(["top", undefined, undefined]);
    expect(asked({ ...pivot, sort: "value_desc" })).toEqual(["top", "a,b,c", undefined]);
    expect(asked({ ...pivot, totals: true })).toEqual(["top", "a,b,c", ""]);
  });
});

describe("the layout of a matrix", () => {
  // East has nothing in 2025, so the first row doesn't show the order of the columns.
  const cells = [["East", "2026", 5], ["North", "2025", 1], ["North", "2026", null], ["West", "2025", 9]];

  it("keeps the columns in order when the first rows have gaps", () => {
    expect(matrixPaths(cells, 1, 1, false, [["2025"], ["2026"]])).toEqual({ rows: [["East"], ["North"], ["West"]], columns: [["2025"], ["2026"]] });
  });

  it("leaves out a last row that may be incomplete", () => {
    expect(matrixPaths(cells, 1, 1, true).rows).toEqual([["East"], ["North"]]);
    expect(matrixPaths(cells.slice(0, 1), 1, 1, true).rows).toEqual([["East"]]);
  });

  it("works with only rows or only columns", () => {
    expect(matrixPaths([["East", 1], ["West", 2]], 1, 0, false)).toEqual({ rows: [["East"], ["West"]], columns: [[]] });
    expect(matrixPaths([["2025", 1], ["2026", 2]], 0, 1, false)).toEqual({ rows: [[]], columns: [["2025"], ["2026"]] });
  });

  it("sorts rows by their total, with blanks last", () => {
    const totals = byPath([["East", 5], ["North", null], ["South", 0], ["West", 9]], 1);
    const rows = [["East"], ["North"], ["South"], ["West"]];
    expect(sortByValue(rows, totals, "value_desc").flat()).toEqual(["West", "East", "South", "North"]);
    expect(sortByValue(rows, totals, "value_asc").flat()).toEqual(["South", "East", "West", "North"]);
  });

  it("nests rows, and hides what is in a closed group", () => {
    const rows = [["East", "A", "1"], ["East", "A", "2"], ["East", null, "1"], ["West", "A", "1"]];
    const text = (closed: string[]) => nestedLines(rows, new Set(closed)).map(({ path, group }) => `${group ? "+" : ""}${path.map(String).join("/")}`);
    expect(text([])).toEqual(["+East", "+East/A", "East/A/1", "East/A/2", "+East/null", "East/null/1", "+West", "+West/A", "West/A/1"]);
    expect(text([pathKey(["East"]), pathKey(["West", "A"])])).toEqual(["+East", "+West", "+West/A"]);
  });

  it("puts one heading over neighbors that share it", () => {
    const levels = columnHeadings([["2025", "Q1"], ["2025", "Q2"], ["2026", "Q1"]]);
    expect(levels.map((level) => level.map(({ path, count }) => [path.at(-1), count]))).toEqual([[["2025", 2], ["2026", 1]], [["Q1", 1], ["Q2", 1], ["Q1", 1]]]);
    expect(columnHeadings([[]])).toEqual([]);
  });
});
