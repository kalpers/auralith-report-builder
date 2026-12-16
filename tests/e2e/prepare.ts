import { loadEnvConfig } from "@next/env";

import { closeConnections } from "@/db";
import { env } from "@/config/env";
import { administratorLink } from "@/modules/accounts/people";
import { personForSession, redeemLink } from "@/modules/accounts/sign-in";
import { sampleReport } from "@/modules/reports/sample";
import { createReport } from "@/modules/reports/store";

import { resetTestDatabase } from "../database";
import { ADMIN, E2E_DATABASE } from "./settings";

/** Starts the browser tests from an empty database with one administrator and the sample report. */
async function main() {
  // The test settings were put in place by playwright.config.ts, and win over .env.
  if (!env().APP_DATABASE_URL.endsWith(`/${E2E_DATABASE}`)) throw new Error("Refusing to empty a database that isn't the browser tests' own.");
  await resetTestDatabase(loadEnvConfig(process.cwd()).combinedEnv.APP_DATABASE_URL!, E2E_DATABASE);
  const link = await administratorLink({ email: ADMIN.email, name: ADMIN.name });
  const session = await redeemLink(link!.split("/").at(-1)!, ADMIN.password);
  await createReport((await personForSession(session))!, "Furniture sales", null, sampleReport());
}

main().finally(closeConnections);
