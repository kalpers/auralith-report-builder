import type { Catalog } from "@/modules/model/links";
import type { CompiledQuery } from "@/modules/query/compile";
import type { Dialect } from "@/modules/query/dialect";
import type { Engine } from "@/modules/sources/rules";

/** Why a database refused something, for the reasons a person can do something about. */
export type Refusal =
  | "too-slow" | "not-allowed" | "changed" | "bad-value" | "cant-compare"
  | "wrong-login" | "no-database" | "too-many-connections";

/** Runs one query. Gives each row as a list, in the order of the query's columns. */
export type Read = (text: string, params?: string[]) => Promise<unknown[][]>;

/**
 * The open connections to a database people report on, whatever kind it is. A new kind needs one of
 * these and a `Dialect`. It works in UTC, stops a query after 15 seconds, and only reads where the database can enforce that.
 */
export type Database = {
  dialect: Dialect;
  read: Read;
  /**
   * Runs a query with its checks, all on the data as it was at one moment. When a check finds a row, the
   * answer is the `problem` and never the rows.
   */
  readChecked: (query: Pick<CompiledQuery, "text" | "params" | "checks" | "order">) => Promise<{ rows: unknown[][]; problem?: undefined } | { problem: string }>;
  /** Reads the tables, their columns and how they are linked. */
  catalog: () => Promise<Catalog>;
  /** Whether this is where the app keeps its own accounts, and whether this user could change data. */
  risks: () => Promise<{ accounts: boolean; writes: boolean }>;
  /** Empty when the reason isn't one of these. */
  refusal: (error: unknown) => Refusal | undefined;
  /** Waits this many seconds for queries that are still running. Without it, until they are done. */
  close: (seconds?: number) => Promise<void>;
};

export type DataAddress = {
  engine: Engine; host: string; port: number; database: string; username: string;
  /** For Snowflake, the private key. */
  password: string;
  ssl: "require" | "verify-full" | false;
  /** Only for Snowflake: what does the work, and the role that decides what may be read. */
  warehouse?: string | null;
  role?: string | null;
};

/** `readChecked` for databases where several queries can share one snapshot. */
export async function checkedWith(read: Read, { text, params, checks }: Pick<CompiledQuery, "text" | "params" | "checks">) {
  for (const check of checks) if ((await read(check.text)).length) return { problem: check.problem };
  return { rows: await read(text, params) };
}
