import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";

import { env } from "@/config/env";

const MAX_BYTES = 5_000_000;
const MOST_CAUSES = 5;

type Known = Error & { code?: unknown; query?: unknown };

/**
 * An error as text, without the values people typed or stored. Database errors carry those beside the
 * query, and these are never read: the parameters, the row in `detail`, and messages that quote a value.
 */
export function describeError(error: unknown, depth = 0): string {
  if (!(error instanceof Error)) return `Something that isn't an error was thrown (${typeof error}).`;
  const { code, query } = error as Known;
  const fromDatabase = error.name === "PostgresError";
  const isQuery = typeof query === "string";
  let message = error.message;
  // Class 22 is bad data, such as: invalid input syntax for type uuid: "what was typed".
  if (fromDatabase && String(code).startsWith("22")) message = "The database refused a value. It isn't kept here.";
  // Drizzle puts the query and its parameters in the message.
  else if (message.startsWith("Failed query:")) message = "The query failed.";

  const lines = [`${error.name}${typeof code === "string" ? ` ${code}` : ""}: ${message}`];
  if (isQuery) lines.push(`Query: ${query}`);
  // A stack starts with the message, so only the calls at its end are kept.
  lines.push(...(/(?:\n\s+at .*)+\s*$/.exec(error.stack ?? "")?.[0].trim().split(/\n\s*/) ?? []));
  const text = lines.join("\n").replaceAll("\n", "\n  ");
  return error.cause !== undefined && depth < MOST_CAUSES ? `${text}\nCaused by ${describeError(error.cause, depth + 1)}` : text;
}

/** Keeps the file and one older one, so the log never takes more than about twice MAX_BYTES. */
export function appendToLog(file: string, entry: string, maxBytes = MAX_BYTES) {
  mkdirSync(dirname(file), { recursive: true });
  if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) >= maxBytes) renameSync(file, `${file}.old`);
  appendFileSync(file, entry, { mode: 0o600 });
}

/**
 * Writes an unexpected error to the terminal and the log file, and returns the code to show to the person.
 * `where` must not hold secrets: for a page, give its route and not its address.
 */
export function logError(error: unknown, where: string, code = randomBytes(4).toString("hex")): string {
  const entry = `${new Date().toISOString()} [${code}] ${where}\n${describeError(error)}\n\n`;
  console.error(entry);
  try {
    const file = env().ERROR_LOG;
    if (file) appendToLog(file, entry);
  } catch (problem) {
    // Failing to write must never replace the answer to the person.
    console.error(`The error above isn't in the log file: ${(problem as Error).message}`);
  }
  return code;
}

/** Whether a database couldn't be reached or signed in to, as opposed to refusing a query. */
export function isUnreachable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code } = error as Known;
  // Network errors, then PostgreSQL's: connection lost, wrong password, no such database, too many, shutting down or starting.
  if (typeof code === "string" && /^(ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|CONNECT|08|28|3D000|53300|57P0)/.test(code)) return true;
  return isUnreachable(error.cause);
}
