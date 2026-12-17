import { sql } from "drizzle-orm";

import { ReportError } from "@/modules/query/formula";

import journal from "../../drizzle/meta/_journal.json";

import { appDb } from ".";

/** The newest change to report storage that this version of the app was built with. */
const NEEDED = Math.max(...journal.entries.map((entry) => entry.when));

/** The app was updated, but `db:setup` wasn't run after it. */
export class StorageOutdated extends ReportError {
  /** Next.js passes this on to src/app/error.tsx, and never the message. */
  readonly digest = "storage-outdated";
  constructor() {
    super('Report storage isn\'t ready for this version of the app. On the computer that runs the app, run "npm run db:setup". Then try again.');
  }
}

/** The newest change that was made to report storage. Zero when it was never set up. */
async function newestChange(): Promise<number> {
  try {
    const [row] = await appDb().execute<{ at: string | null }>(sql`select max(created_at)::text as at from drizzle.__drizzle_migrations`);
    return Number(row?.at ?? 0);
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code ?? "";
    // No such table or schema.
    if (code === "42P01" || code === "3F000") return 0;
    throw error;
  }
}

// `next dev` reloads modules, so the answer is kept on globalThis, for the version it was about.
const store = globalThis as unknown as { auralithStorage?: number };

/** Stops with clear advice when report storage is older than the app. Once it is up to date, it isn't asked again. */
export async function requireStorage() {
  if (store.auralithStorage === NEEDED) return;
  if ((await newestChange()) < NEEDED) throw new StorageOutdated();
  store.auralithStorage = NEEDED;
}
