import { parseArgs } from "node:util";

import { closeConnections } from "@/db";
import { requireStorage } from "@/db/storage-version";
import { administratorLink } from "@/modules/accounts/people";
import { emailSchema, personNameSchema } from "@/modules/accounts/rules";

const USAGE = 'npm run admin:link -- --email you@example.com --name "Your Name"';

/** Makes the first administrator, or a new password link for an administrator who is locked out. */
async function main() {
  const { values } = parseArgs({ options: { email: { type: "string" }, name: { type: "string" } } });
  const email = emailSchema.safeParse(values.email ?? "");
  const name = values.name === undefined ? undefined : personNameSchema.parse(values.name);
  if (!email.success) throw new Error(`Give a valid email address: ${USAGE}`);
  await requireStorage();
  const link = await administratorLink({ email: email.data, name });
  if (!link) {
    throw new Error(
      `No link was made. The first administrator needs a name too: ${USAGE}\nWhen there already is an administrator, they invite people on the People page.`,
    );
  }
  console.log(`Open this link to choose a password. It works once, for 7 days:\n\n${link}\n`);
}

main()
  .catch((error: unknown) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  })
  .finally(closeConnections);
