import { createHash, createPrivateKey, createPublicKey, createSign, type KeyObject } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

import type { CompiledQuery } from "@/modules/query/compile";
import { snowflakeDialect } from "@/modules/query/snowflake-dialect";

import type { DataAddress, Database, Refusal } from "./database";
import { readSnowflakeCatalog, type ReadNamed } from "./snowflake-catalog";

/**
 * Talks to Snowflake's SQL API, so it needs no driver. Written from Snowflake's documentation, and not yet
 * tried on a real account: the tests use a stand-in.
 */

const TIME_LIMIT = 15_000;
const TOKEN_LIFETIME = 50 * 60;
const MOST_TRIES = 4;

/** `code` is Snowflake's own number, or starts with CONNECT_ when it wasn't reached or didn't let us in. */
export class SnowflakeError extends Error {
  override name = "SnowflakeError";
  constructor(message: string, readonly code: string, readonly sqlState = "", readonly query?: string) {
    super(message);
  }
}

function refusalOf(error: unknown): Refusal | undefined {
  if (!(error instanceof SnowflakeError)) return undefined;
  const { code, sqlState } = error;
  if (code === "TIMEOUT" || code === "000630" || code === "000604" || sqlState === "57014") return "too-slow";
  if (code === "CONNECT_LOGIN" || code === "CONNECT_KEY") return "wrong-login";
  if (code === "CONNECT_BUSY") return "too-many-connections";
  if (code === "003001" || sqlState === "42501") return "not-allowed";
  // "Doesn't exist or not authorized", and an unknown column.
  if (code === "002003" || code === "000904") return "changed";
  if (sqlState.startsWith("22")) return "bad-value";
  if (code === "001044") return "cant-compare";
  return undefined;
}

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** The token that proves we hold the private key. The key itself never leaves this computer. */
export function tokenFor(key: KeyObject, host: string, username: string, now: number): string {
  const fingerprint = createHash("sha256").update(createPublicKey(key).export({ type: "spki", format: "der" })).digest("base64");
  // The address can name the region after the account, and the token must not.
  const user = `${host.split(".")[0]}.${username}`.toUpperCase();
  const content = `${base64url({ alg: "RS256", typ: "JWT" })}.${base64url({ iss: `${user}.SHA256:${fingerprint}`, sub: user, iat: now, exp: now + TOKEN_LIFETIME })}`;
  return `${content}.${createSign("RSA-SHA256").update(content).sign(key, "base64url")}`;
}

function keyFrom(text: string): KeyObject {
  try {
    const key = createPrivateKey(text);
    if (key.asymmetricKeyType === "rsa") return key;
  } catch {
    // The reason could quote the key.
  }
  throw new SnowflakeError("The private key can't be read.", "CONNECT_KEY");
}

type Answer = {
  code?: string; message?: string; sqlState?: string; statementHandle?: string;
  resultSetMetaData?: { rowType: { name: string; type: string }[]; partitionInfo?: unknown[] };
  data?: (string | null)[][];
};

const CHECKED = "auralith_problem";

/** Snowflake only promises one moment within a statement, so the checks and the query go in the same one. */
export function withChecks({ text, checks, order }: Pick<CompiledQuery, "text" | "checks" | "order">): string {
  const found = checks.map((check, i) => `when (select count(*) from (\n${check.text}\n)) > 0 then ${i}`).join("\n");
  return `select checked.${CHECKED}, answer.*
from (select case\n${found}\nelse -1 end as ${CHECKED}) checked
left join (select found.*, true as auralith_found from (\n${text}\n) found) answer on checked.${CHECKED} = -1${order.length ? `\norder by ${order.join(", ")}` : ""}`;
}

export function openSnowflake(address: DataAddress, max: number): Database {
  const { host, database, username, password, warehouse, role } = address;
  let key: KeyObject | undefined;
  let token: { text: string; until: number } | undefined;

  const bearer = () => {
    const now = Math.floor(Date.now() / 1000);
    // Renewed well before it ends, so it lasts for a whole query.
    if (!token || token.until < now + 300) token = { text: tokenFor((key ??= keyFrom(password)), host, username, now), until: now + TOKEN_LIFETIME };
    return token.text;
  };

  let running = 0;
  const waiting: (() => void)[] = [];
  /** At most `max` queries at once. */
  async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else running++;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  }

  async function send(path: string, body?: object, query?: string): Promise<{ status: number; answer: Answer }> {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(`https://${host}/api/v2/statements${path}`, {
        method: body ? "POST" : "GET",
        // A token must never follow a redirect to another server.
        redirect: "error",
        signal: AbortSignal.timeout(TIME_LIMIT + 10_000),
        headers: {
          Authorization: `Bearer ${bearer()}`, "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT",
          "Content-Type": "application/json", Accept: "application/json", "User-Agent": "auralith-report-builder",
        },
        ...(body && { body: JSON.stringify(body) }),
      });
      const answer = (await response.json().catch(() => ({}))) as Answer;
      const { status } = response;
      if (status === 200 || status === 202) return { status, answer };
      if (status === 429 && attempt < MOST_TRIES) {
        await wait(300 * 2 ** attempt * (0.5 + Math.random()));
        continue;
      }
      if (status === 408) throw new SnowflakeError("The query took too long.", "TIMEOUT", "", query);
      if (status === 401 || status === 403) throw new SnowflakeError(`Snowflake refused to sign in (${answer.code ?? status}).`, "CONNECT_LOGIN");
      if (status === 429) throw new SnowflakeError("Snowflake has too many requests.", "CONNECT_BUSY");
      if (status >= 500 || status === 404) throw new SnowflakeError(`Snowflake answered with status ${status}.`, `CONNECT_${status}`);
      const problem = new SnowflakeError(answer.message ?? `Snowflake answered with status ${status}.`, answer.code ?? String(status), answer.sqlState, query);
      // Messages about a bad value quote it, and the error log must not.
      if (refusalOf(problem) === "bad-value") problem.message = "The database refused a value. It isn't kept here.";
      throw problem;
    }
  }

  const ask = (text: string, params: string[] = []) => inTurn(async () => {
    const stop = Date.now() + TIME_LIMIT;
    let { status, answer } = await send("", {
      statement: text, timeout: TIME_LIMIT / 1000, database, warehouse: warehouse || undefined, role: role || undefined,
      parameters: { timezone: "UTC", query_tag: "auralith-report-builder" },
      ...(params.length && { bindings: Object.fromEntries(params.map((value, i) => [i + 1, { type: "TEXT", value }])) }),
    }, text);
    const handle = encodeURIComponent(answer.statementHandle ?? "");
    while (status === 202) {
      if (Date.now() > stop) {
        await send(`/${handle}/cancel`, {}).catch(() => {});
        throw new SnowflakeError("The query took too long.", "TIMEOUT", "", text);
      }
      await wait(400);
      ({ status, answer } = await send(`/${handle}`, undefined, text));
    }
    const { rowType = [], partitionInfo = [] } = answer.resultSetMetaData ?? {};
    const rows = [...(answer.data ?? [])];
    for (let part = 1; part < partitionInfo.length; part++) rows.push(...((await send(`/${handle}?partition=${part}`, undefined, text)).answer.data ?? []));
    // Every value comes as text.
    const numeric = rowType.map(({ type }) => /^(fixed|real|float|decfloat)$/i.test(type));
    return {
      names: rowType.map(({ name }) => name.toLowerCase()),
      rows: rows.map((row) => row.map((value, i) => (value !== null && numeric[i] ? Number(value) : value))) as unknown[][],
    };
  });
  const readNamed: ReadNamed = async (text) => {
    const { names, rows } = await ask(text);
    return rows.map((row) => Object.fromEntries(names.map((name, i) => [name, row[i]])));
  };

  return {
    dialect: snowflakeDialect,
    read: async (text, params) => (await ask(text, params)).rows,
    readChecked: async (query) => {
      const { rows } = await ask(withChecks(query), query.params);
      const problem = query.checks[Number(rows[0]?.[0] ?? -1)]?.problem;
      if (problem !== undefined) return { problem };
      // The join gives one row when the query has none. Only then is its own marker blank.
      return { rows: rows.filter((row) => row.at(-1) !== null).map((row) => row.slice(1, -1)) };
    },
    catalog: () => readSnowflakeCatalog(readNamed, database),
    risks: async () => {
      const [found] = await readNamed(`
        select count(*) as writes from information_schema.table_privileges
        where privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'OWNERSHIP')
          and grantee in (select role_name from information_schema.enabled_roles)`);
      return { accounts: false, writes: Number(found?.writes ?? 0) > 0 };
    },
    refusal: refusalOf,
    close: async () => {},
  };
}
