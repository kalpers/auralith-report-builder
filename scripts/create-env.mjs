import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const KEY = /^DATA_SOURCE_KEY=[ \t]*(?=\r?$)/m;
const key = `DATA_SOURCE_KEY=${randomBytes(32).toString("hex")}`;

if (existsSync(".env")) {
  // Never replaces a key: the saved database passwords can't be read without it.
  const text = readFileSync(".env", "utf8");
  if (KEY.test(text)) writeFileSync(".env", text.replace(KEY, key));
  else if (!/^\s*(export\s+)?DATA_SOURCE_KEY\s*=/m.test(text)) {
    writeFileSync(".env", `${text.replace(/\s*$/, "")}\n\n# Encrypts the passwords of databases added in the app. Keep a copy somewhere safe.\n${key}\n`);
  } else {
    console.log(".env is complete, so it was left alone.");
    process.exit();
  }
  console.log("Added DATA_SOURCE_KEY to .env, and left the rest alone.");
} else {
  const admin = randomBytes(18).toString("hex");
  const reader = randomBytes(18).toString("hex");
  const text = readFileSync(".env.example", "utf8")
    .replace(/^#.*env:create.*\r?\n\r?\n/, "")
    .replace("report_reader:change_me", `report_reader:${reader}`)
    .replaceAll("change_me", admin)
    .replace(KEY, key);
  writeFileSync(".env", text, { mode: 0o600 });
  console.log("Created .env with random local passwords.");
}
