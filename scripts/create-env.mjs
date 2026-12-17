import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** Settings that older versions didn't have. A value that is there is never replaced: saved passwords can't be read without their key. */
const ADDED = [
  { name: "DATA_SOURCE_KEY", value: randomBytes(32).toString("hex"), about: "Encrypts the passwords of databases added in the app. Keep a copy somewhere safe." },
  // SQL Server wants capitals, small letters and digits.
  { name: "SQLSERVER_PASSWORD", value: `Aa1${randomBytes(18).toString("hex")}`, about: "The administrator of the SQL Server test container." },
];
const empty = (name) => new RegExp(`^${name}=[ \\t]*(?=\\r?$)`, "m");

if (existsSync(".env")) {
  const before = readFileSync(".env", "utf8");
  let text = before;
  const added = [];
  for (const { name, value, about } of ADDED) {
    if (empty(name).test(text)) text = text.replace(empty(name), `${name}=${value}`);
    else if (!new RegExp(`^\\s*(export\\s+)?${name}\\s*=`, "m").test(text)) text = `${text.replace(/\s*$/, "")}\n\n# ${about}\n${name}=${value}\n`;
    else continue;
    added.push(name);
  }
  if (text !== before) writeFileSync(".env", text);
  console.log(added.length ? `Added ${added.join(" and ")} to .env, and left the rest alone.` : ".env is complete, so it was left alone.");
} else {
  const admin = randomBytes(18).toString("hex");
  const reader = randomBytes(18).toString("hex");
  let text = readFileSync(".env.example", "utf8")
    .replace(/^#.*env:create.*\r?\n\r?\n/, "")
    .replace("report_reader:change_me", `report_reader:${reader}`)
    .replaceAll("change_me", admin);
  for (const { name, value } of ADDED) text = text.replace(empty(name), `${name}=${value}`);
  writeFileSync(".env", text, { mode: 0o600 });
  console.log("Created .env with random local passwords.");
}
