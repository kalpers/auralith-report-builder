import type { Catalog } from "@/modules/model/links";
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
  /** Every query in `work` sees the data as it was at one moment. */
  inSnapshot: <T>(work: (read: Read) => Promise<T>) => Promise<T>;
  /** Reads the tables, their columns and how they are linked. */
  catalog: () => Promise<Catalog>;
  /** Whether this is where the app keeps its own accounts, and whether this user could change data. */
  risks: () => Promise<{ accounts: boolean; writes: boolean }>;
  /** Empty when the reason isn't one of these. */
  refusal: (error: unknown) => Refusal | undefined;
  /** Waits this many seconds for queries that are still running. Without it, until they are done. */
  close: (seconds?: number) => Promise<void>;
};

export type DataAddress = { engine: Engine; host: string; port: number; database: string; username: string; password: string; ssl: "require" | "verify-full" | false };
