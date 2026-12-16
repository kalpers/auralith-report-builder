import { expect, it } from "vitest";

import { seal, unseal } from "./secret-box";

const KEY = "ab".repeat(32);

it("opens only with the same key, for the same owner, and unchanged", () => {
  const box = seal("pässword", KEY, "one");
  expect(box).not.toContain("pässword");
  expect(unseal(box, KEY, "one")).toBe("pässword");
  expect(unseal(box, "cd".repeat(32), "one")).toBeUndefined();
  expect(unseal(box, KEY, "two")).toBeUndefined();
  const [version, nonce, tag] = box.split(".");
  expect(unseal([version, nonce, tag, Buffer.from("other").toString("base64url")].join("."), KEY, "one")).toBeUndefined();
  for (const broken of ["", "v1", "v1.a.b.c", "plain text"]) expect(unseal(broken, KEY, "one"), broken).toBeUndefined();
});

it("never makes the same box twice", () => {
  expect(seal("same", KEY, "one")).not.toBe(seal("same", KEY, "one"));
});
