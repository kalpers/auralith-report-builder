import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

if (existsSync(".env")) {
  console.log(".env already exists, so it was left alone.");
} else {
  const admin = randomBytes(18).toString("hex");
  const reader = randomBytes(18).toString("hex");
  const text = readFileSync(".env.example", "utf8")
    .replace(/^#.*env:create.*\r?\n\r?\n/, "")
    .replace("report_reader:change_me", `report_reader:${reader}`)
    .replaceAll("change_me", admin);
  writeFileSync(".env", text, { mode: 0o600 });
  console.log("Created .env with random local passwords.");
}
