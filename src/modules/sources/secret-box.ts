import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const METHOD = "aes-256-gcm";
const VERSION = "v1";

/** Encrypts a text. `owner` is checked again on opening, so a box copied to another row won't open. */
export function seal(text: string, key: string, owner: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(METHOD, Buffer.from(key, "hex"), nonce).setAAD(Buffer.from(owner));
  const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [VERSION, ...[nonce, cipher.getAuthTag(), sealed].map((part) => part.toString("base64url"))].join(".");
}

/** The text, or undefined with another key, another owner, or a box that was changed. */
export function unseal(box: string, key: string, owner: string): string | undefined {
  const [version, ...parts] = box.split(".");
  const [nonce, tag, sealed] = parts.map((part) => Buffer.from(part, "base64url"));
  if (version !== VERSION || !nonce || !tag || !sealed) return undefined;
  try {
    const decipher = createDecipheriv(METHOD, Buffer.from(key, "hex"), nonce, { authTagLength: 16 }).setAAD(Buffer.from(owner)).setAuthTag(tag);
    return Buffer.concat([decipher.update(sealed), decipher.final()]).toString("utf8");
  } catch {
    return undefined;
  }
}
