import mssql from "mssql";

import { sqlServerDialect } from "@/modules/query/sql-server-dialect";

import { checkedWith, type DataAddress, type Database, type Read, type Refusal } from "./database";
import { readSqlServerCatalog } from "./sql-server-catalog";

const TIME_LIMIT = 15_000;

/** The server's own numbers for what went wrong, and the driver's codes. */
const REFUSALS: Record<string, Refusal> = {
  TIMEOUT: "too-slow",
  229: "not-allowed", 230: "not-allowed", 916: "not-allowed",
  207: "changed", 208: "changed",
  // Values that can't be read as another type, or that are too large for it.
  220: "bad-value", 232: "bad-value", 241: "bad-value", 242: "bad-value", 245: "bad-value", 248: "bad-value", 295: "bad-value",
  517: "bad-value", 529: "bad-value", 1007: "bad-value", 8114: "bad-value", 8115: "bad-value", 8134: "bad-value", 8169: "bad-value",
  // No "equals" for these types, no order to group them by, or two ways of comparing text.
  206: "cant-compare", 305: "cant-compare", 306: "cant-compare", 402: "cant-compare", 451: "cant-compare", 468: "cant-compare", 8117: "cant-compare",
  CONNECT_18456: "wrong-login",
  CONNECT_4060: "no-database",
  CONNECT_10928: "too-many-connections", CONNECT_10929: "too-many-connections", CONNECT_17809: "too-many-connections",
};

type DriverError = Error & { code?: string; number?: number; originalError?: unknown; cause?: unknown; errors?: unknown[] };

/** An error without the driver's extras, which can hold the server's answer in full. It has a `code`, and the query without its values. */
class SqlServerError extends Error {
  override name = "SqlServerError";
  constructor(message: string, readonly code: string, readonly query?: string) {
    super(message);
  }
}

/** Every error that led to this one, starting with it. */
function* behind(error: unknown, depth = 0): Generator<DriverError> {
  if (!(error instanceof Error) || depth > 5) return;
  const found = error as DriverError;
  yield found;
  for (const next of [found.originalError, found.cause, ...(found.errors ?? [])]) yield* behind(next, depth + 1);
}

/** `refused` is the number of the last reason the server gave for refusing a connection. */
function plain(error: unknown, query?: string, refused?: number): unknown {
  if (!(error instanceof mssql.MSSQLError)) return error;
  const all = [...behind(error)];
  const number = all.find((item) => typeof item.number === "number")?.number ?? refused;
  if (error instanceof mssql.ConnectionError) {
    // What the network or the certificate check said. Those codes mean the same for every database.
    const network = all.map((item) => item.code).find((code) => code && !/^(ESOCKET|ELOGIN|ETIMEOUT|EINSTLOOKUP|ECONNCLOSED|ENOTOPEN)$/.test(code));
    const code = network ?? ((error as DriverError).code === "ELOGIN" ? `CONNECT_${number ?? "LOGIN"}` : "CONNECT_TIMEOUT");
    return new SqlServerError(error.message, code);
  }
  const code = (error as DriverError).code === "ETIMEOUT" ? "TIMEOUT" : String(number ?? (error as DriverError).code);
  // Messages about a bad value quote it, and the error log must not.
  const message = REFUSALS[code] === "bad-value" ? "The database refused a value. It isn't kept here." : error.message;
  return new SqlServerError(message, code, query);
}

async function run(request: mssql.Request, text: string, params: string[] = []): Promise<unknown[][]> {
  try {
    (request as mssql.Request & { arrayRowMode: boolean }).arrayRowMode = true;
    params.forEach((value, i) => request.input(`p${i + 1}`, mssql.NVarChar(4000), value));
    return ((await request.query(text)).recordset ?? []) as unknown as unknown[][];
  } catch (error) {
    throw plain(error, text);
  }
}

/**
 * SQL Server can't make a connection read only, so that has to come from the user's permissions. The app
 * itself only sends the SELECTs that the compiler writes.
 */
export function openSqlServer({ host, port, database, username, password, ssl }: DataAddress, max: number): Database {
  let refused: number | undefined;
  const pool = new mssql.ConnectionPool({
    server: host, port, database, user: username, password,
    pool: { min: 0, max, idleTimeoutMillis: 60_000 },
    connectionTimeout: 10_000,
    requestTimeout: TIME_LIMIT,
    options: { appName: "auralith-report-builder", encrypt: ssl !== false, trustServerCertificate: ssl !== "verify-full" },
    beforeConnect: (connection) => {
      // The driver only says that signing in failed. The first number says why: a missing database also counts as that.
      let first: number | undefined;
      connection.on("errorMessage", ({ number }: { number: number }) => (refused = first ??= number));
    },
  });
  // A connection that breaks while nobody uses it is replaced at the next query.
  pool.on("error", () => {});
  let opening: Promise<mssql.ConnectionPool> | undefined;
  const connect = () =>
    (opening ??= pool.connect().catch((error: unknown) => {
      opening = undefined;
      throw plain(error, undefined, refused);
    }));
  // A snapshot leaves its isolation level behind on the connection. Said here, it only counts for this query.
  const read: Read = async (text, params) => run(new mssql.Request(await connect()), `set transaction isolation level read committed;\n${text}`, params);

  return {
    dialect: sqlServerDialect,
    read,
    readChecked: async (query) => {
      // Without snapshots, locks keep the rows as they were. Others have to wait until this is done.
      const [[allowed]] = (await read("select cast(snapshot_isolation_state as int) from sys.databases where database_id = db_id()")) as [[number]];
      const { SNAPSHOT, SERIALIZABLE } = mssql.ISOLATION_LEVEL;
      const transaction = new mssql.Transaction(await connect());
      await transaction.begin(allowed === 1 ? SNAPSHOT : SERIALIZABLE);
      try {
        return await checkedWith((text, params) => run(new mssql.Request(transaction), text, params), query);
      } finally {
        // Nothing was changed. After some errors the server has already ended it.
        await transaction.rollback().catch(() => {});
      }
    },
    catalog: () => readSqlServerCatalog(read),
    risks: async () => {
      const [[writes]] = (await read(`
        select case when exists (
          select 1 from sys.objects o join sys.schemas s on s.schema_id = o.schema_id
          cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('ALTER')) p (name)
          where o.type in ('U', 'V') and o.is_ms_shipped = 0
            and has_perms_by_name(quotename(s.name) + '.' + quotename(o.name), 'OBJECT', p.name) = 1
        ) then 1 else 0 end`)) as [[number]];
      return { accounts: false, writes: writes === 1 };
    },
    refusal: (error) => {
      const { code } = error as { code?: unknown };
      return typeof code === "string" ? REFUSALS[code] : undefined;
    },
    close: async () => {
      await opening?.catch(() => {});
      await pool.close();
    },
  };
}
