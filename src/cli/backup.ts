import { parseArgs } from "node:util";

import { env } from "@/config/env";
import { backup, restore, type Counts } from "@/db/backup";

const FOLDER = "backups";
const USAGE = "npm run restore -- backups/<file>.dump";

const many = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`;
const contents = ({ people, reports }: Counts) => `${many(people, "account", "accounts")} and ${many(reports, "report", "reports")}`;

/** `backup` saves all accounts and reports to a file. `restore <file>` puts them back. */
async function main() {
  const [action, file, ...rest] = parseArgs({ allowPositionals: true }).positionals;
  const url = env().APP_DATABASE_URL;
  if (action === "backup" && !file) {
    const made = await backup(url, FOLDER);
    console.log(`Saved ${contents(made)} to ${made.file}\nIt holds email addresses, password hashes and encrypted database passwords. Keep a copy somewhere safe, on another disk.`);
  } else if (action === "restore" && file && !rest.length) {
    const done = await restore(url, file, FOLDER);
    console.log(`Restored ${contents(done)}. Everyone has to sign in again.`);
    if (done.saved) console.log(`What was there before is in ${done.saved}\nRestore that file to undo this.`);
  } else {
    throw new Error(`Give one file to restore: ${USAGE}`);
  }
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
