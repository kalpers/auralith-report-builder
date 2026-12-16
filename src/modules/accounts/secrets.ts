import { createHash, randomBytes } from "node:crypto";

/** Secrets go to the browser. The database only keeps their hash. */
export const newSecret = () => randomBytes(32).toString("base64url");
export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");
