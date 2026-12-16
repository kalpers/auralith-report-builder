import { describe, expect, it } from "vitest";

import { accessTo, EVERYONE, ROLES } from "./roles";
import { passwordProblem, safeNext } from "./rules";

describe("access to a report", () => {
  // own share: - none, v view, e edit
  const expected: Record<string, (string | undefined)[]> = {
    //               -          v       e
    "builder none": [undefined, "view", "edit"],
    "builder view": ["view", "view", "edit"],
    "builder edit": ["edit", "edit", "edit"],
    "viewer none": [undefined, "view", "view"],
    "viewer view": ["view", "view", "view"],
    "viewer edit": ["view", "view", "view"],
  };
  for (const role of ROLES) {
    for (const everyone of EVERYONE) {
      // Administrators get no more than builders.
      const row = expected[`${role === "admin" ? "builder" : role} ${everyone}`]!;
      it(`${role}, everyone: ${everyone}`, () => {
        expect([null, false, true].map((canEdit) => accessTo({ id: "me", role }, { ownerId: "other", everyone, canEdit }))).toEqual(row);
      });
    }
  }

  it("gives owners everything, unless they became a viewer", () => {
    const own = { ownerId: "me", everyone: "none", canEdit: null } as const;
    expect(ROLES.map((role) => accessTo({ id: "me", role }, own))).toEqual(["owner", "owner", "view"]);
  });

  it("hides reports without an owner", () => {
    expect(accessTo({ id: "me", role: "admin" }, { ownerId: null, everyone: "none", canEdit: null })).toBeUndefined();
  });
});

describe("where to go after signing in", () => {
  it("stays inside the app", () => {
    expect(safeNext("/reports/1?a=b")).toBe("/reports/1?a=b");
    for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "javascript:alert(1)", "", undefined, ["/a"]]) {
      expect(safeNext(bad)).toBe("/");
    }
  });
});

describe("passwords", () => {
  const person = { name: "Maria Fernandez", email: "maria.fernandez@example.com" };
  it("refuses short, common and personal ones", () => {
    for (const bad of ["short", "aaaaaaaaaaaaaa", "password1234", "Maria.Fernandez", "maria.fernandez@example.com", "x".repeat(129)]) {
      expect(passwordProblem(bad, person), bad).toBeDefined();
    }
    expect(passwordProblem("wooden lamp by the sea", person)).toBeUndefined();
  });
});
