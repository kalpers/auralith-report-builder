import postgres, { type Sql } from "postgres";

import { postgresDialect } from "@/modules/query/postgres-dialect";

import type { DataAddress, Database, Read, Refusal } from "./database";
import { readCatalog } from "./postgres-catalog";

/** Report queries: read only, in UTC, and stopped after 15 seconds. The role should be read only too. */
const REPORTING = {
  onnotice: () => {},
  connection: {
    application_name: "auralith-report-builder",
    default_transaction_read_only: true,
    statement_timeout: 15_000,
    TimeZone: "UTC",
    DateStyle: "ISO, YMD",
  },
};

const REFUSALS: [RegExp, Refusal][] = [
  [/^57014$/, "too-slow"],
  [/^42501$/, "not-allowed"],
  [/^(42P01|42703)$/, "changed"],
  [/^22/, "bad-value"],
  // No "equals" for these types, no order to group them by, or two ways of comparing text.
  [/^(42883|42P2[12]|42725)$/, "cant-compare"],
  [/^28/, "wrong-login"],
  [/^3D000$/, "no-database"],
  [/^53300$/, "too-many-connections"],
];

const readOn = (sql: Pick<Sql, "unsafe">): Read => async (text, params) => [...(await sql.unsafe(text, params).values())];

export type PostgresDatabase = Database & { sql: Sql };

function database(sql: Sql): PostgresDatabase {
  return {
    sql,
    dialect: postgresDialect,
    read: readOn(sql),
    inSnapshot: async <T>(work: (read: Read) => Promise<T>) =>
      (await sql.begin("isolation level repeatable read read only", (tx) => work(readOn(tx)))) as T,
    catalog: () => readCatalog(sql),
    risks: async () => {
      const [found] = await sql<{ accounts: boolean; writes: boolean }[]>`
        select to_regclass('public.account_links') is not null and to_regclass('public.sign_in_failures') is not null as accounts,
          exists (
            select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where c.relkind in ('r', 'p') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
              and has_schema_privilege(n.oid, 'USAGE') and has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
          ) as writes`;
      return found!;
    },
    refusal: (error) => {
      const { code } = error as { code?: unknown };
      return typeof code === "string" ? REFUSALS.find(([codes]) => codes.test(code))?.[1] : undefined;
    },
    close: (seconds) => sql.end(seconds === undefined ? undefined : { timeout: seconds }),
  };
}

/** The database in .env. */
export const openPostgresUrl = (url: string, max: number) => database(postgres(url, { ...REPORTING, max }));

/** A database that was added in the app. Connections nobody uses are closed after a minute. */
export const openPostgres = ({ host, port, database: name, username, password, ssl }: DataAddress, max: number): Database =>
  database(postgres({ host, port, database: name, username, password, ssl, ...REPORTING, max, idle_timeout: 60, connect_timeout: 10 }));
