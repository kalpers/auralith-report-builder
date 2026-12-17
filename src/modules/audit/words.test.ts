import { describe, expect, it } from "vitest";

import { difference, listed } from "./words";

describe("the words of an entry", () => {
  it("stay short, however much changed", () => {
    expect(listed(["a", "b"])).toBe("a, b");
    expect(listed(Array.from({ length: 13 }, (_, i) => String(i)))).toBe("0, 1, 2, 3, 4, 5, 6, 7, 8, 9 and 3 more");
    expect(listed(["x".repeat(2000)]).length).toBeLessThan(100);
  });

  it("tell what was added and removed", () => {
    expect(difference(["West", null], [null, "North"])).toEqual({ added: ["North"], removed: ["West"] });
  });
});
