import { expect, it } from "vitest";

import { findBase, reachableFrom, type Model, type Relationship } from "./types";

const edge = (from: string, to: string, added = false): Relationship => ({
  from, to, columns: [["id", "id"]], ...(added && { link: { id: `${from}-${to}`, unique: true, ignoreEmpty: false } }),
});
const modelOf = (...relationships: Relationship[]): Model => ({ tables: [], relationships });
const path = (model: Model, from: string, to: string) => reachableFrom(model, from).get(to)?.map((step) => step.to);

it("follows foreign keys before links, and older links before newer ones, however long the way", () => {
  const keys = [edge("sales", "orders"), edge("orders", "customers"), edge("sales", "items")];
  expect(path(modelOf(...keys, edge("items", "customers", true)), "sales", "customers")).toEqual(["orders", "customers"]);

  const older = [...keys, edge("customers", "areas", true), edge("areas", "zones", true)];
  const way = ["orders", "customers", "areas", "zones"];
  expect(path(modelOf(...older), "sales", "zones")).toEqual(way);
  expect(path(modelOf(...older, edge("items", "zones", true)), "sales", "zones")).toEqual(way);
  expect(path(modelOf(...older, edge("items", "zones", true)), "items", "zones")).toEqual(["zones"]);
});

it("keeps the table it started from when a new link offers another", () => {
  const keys = [edge("sales", "items"), edge("sales", "stores")];
  const wanted = ["items", "stores"];
  expect(findBase(modelOf(...keys), [...wanted, "sales"], wanted)).toBe("sales");
  expect(findBase(modelOf(...keys, edge("items", "stores", true)), [...wanted, "sales"], wanted)).toBe("sales");
  expect(findBase(modelOf(edge("items", "stores", true)), [...wanted, "sales"], wanted)).toBe("items");
  expect(findBase(modelOf(), wanted, wanted)).toBeUndefined();
});

it("ends when links go round in a circle", () => {
  const circle = modelOf(edge("a", "b", true), edge("b", "a", true));
  expect([...reachableFrom(circle, "a").keys()]).toEqual(["a", "b"]);
});
