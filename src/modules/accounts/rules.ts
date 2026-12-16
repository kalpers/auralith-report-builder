import { z } from "zod";

import common from "./data/common-passwords.json";

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email("Enter a valid email address"));
export const personNameSchema = z.string().trim().min(1, "Enter a name").max(100);

const known = new Set<string>(common);
const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Why a password is refused, or undefined. */
export function passwordProblem(password: string, person: { name: string; email: string }): string | undefined {
  if (password.length < 12) return "Use at least 12 characters.";
  if (password.length > 128) return "Use at most 128 characters.";
  const plain = squash(password);
  if (known.has(password.toLowerCase()) || known.has(plain) || new Set(plain).size < 4) return "This password is too common. Choose another.";
  const personal = [person.name, person.email, person.email.split("@")[0]!, "Auralith", "Auralith Report Builder"];
  if (personal.some((text) => squash(text) === plain)) return "Don't use your name, your email address or the product name.";
  return undefined;
}

/** Where to go after signing in. Only places inside this app. */
export const safeNext = (next: unknown) => (typeof next === "string" && /^\/(?![/\\])[^\\\s]*$/.test(next) ? next : "/");
