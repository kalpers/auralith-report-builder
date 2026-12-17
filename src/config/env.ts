import { loadEnvConfig } from "@next/env";
import { z } from "zod";

const schema = z
  .object({
    APP_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** A PostgreSQL database to report on. Empty: only the databases added in the app. */
    DATA_DATABASE_URL: z.union([z.literal("").transform(() => undefined), z.url({ protocol: /^postgres(ql)?$/ })]).optional(),
    /** How long answers from that database are kept in memory. 0: never. */
    DATA_KEEP_MINUTES: z.union([z.literal("").transform(() => 5), z.coerce.number().int().min(0).max(1440)]).default(5),
    APP_BASE_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3300"),
    /** The file for unexpected errors. Empty: only the terminal. */
    ERROR_LOG: z.string().default("logs/errors.log"),
    /** Encrypts the passwords of databases added in the app. Without it, none can be added. */
    DATA_SOURCE_KEY: z.union([z.literal("").transform(() => undefined), z.string().regex(/^[0-9a-f]{64}$/i)]).optional(),
    /** The administrator of the SQL Server test container. The app itself never uses it. */
    SQLSERVER_PASSWORD: z.string().optional(),
    APP_DATABASE_HOST: z.string().regex(/^[\w.-]+:\d+$/).optional(),
  })
  .transform(({ APP_DATABASE_HOST, ...settings }) => ({
    ...settings,
    ...(APP_DATABASE_HOST && reachedAt(APP_DATABASE_HOST, settings)),
    /** How the server that stores the reports is written in .env, and how it is reached from here. */
    APP_SERVER: { written: new URL(settings.APP_DATABASE_URL).host, reached: APP_DATABASE_HOST ?? new URL(settings.APP_DATABASE_URL).host },
  }));

/**
 * In Docker, the server that stores the reports has another address than the one in .env. The data
 * address changes with it only when it is on that same server: your own database stays where it is.
 */
export function reachedAt(host: string, urls: { APP_DATABASE_URL: string; DATA_DATABASE_URL?: string }) {
  const app = new URL(urls.APP_DATABASE_URL);
  const data = urls.DATA_DATABASE_URL ? new URL(urls.DATA_DATABASE_URL) : undefined;
  if (data?.host === app.host) data.host = host;
  app.host = host;
  return { APP_DATABASE_URL: app.href, DATA_DATABASE_URL: data?.href };
}

let cached: z.infer<typeof schema> | undefined;

/** The only place that reads process.env. Read on first use, so `next build` needs no database. */
export function env() {
  if (cached) return cached;
  loadEnvConfig(process.cwd());
  const result = schema.safeParse(process.env);
  if (!result.success) {
    const names = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Missing or invalid settings in .env: ${names}. Run "npm run env:create".`);
  }
  return (cached = result.data);
}
