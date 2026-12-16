import { loadEnvConfig } from "@next/env";
import { z } from "zod";

const schema = z
  .object({
    APP_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    DATA_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    APP_BASE_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3300"),
    /** The file for unexpected errors. Empty: only the terminal. */
    ERROR_LOG: z.string().default("logs/errors.log"),
    APP_DATABASE_HOST: z.string().regex(/^[\w.-]+:\d+$/).optional(),
  })
  .transform(({ APP_DATABASE_HOST, ...settings }) => (APP_DATABASE_HOST ? { ...settings, ...reachedAt(APP_DATABASE_HOST, settings) } : settings));

/**
 * In Docker, the server that stores the reports has another address than the one in .env. The data
 * address changes with it only when it is on that same server: your own database stays where it is.
 */
export function reachedAt(host: string, urls: { APP_DATABASE_URL: string; DATA_DATABASE_URL: string }) {
  const app = new URL(urls.APP_DATABASE_URL);
  const data = new URL(urls.DATA_DATABASE_URL);
  if (data.host === app.host) data.host = host;
  app.host = host;
  return { APP_DATABASE_URL: app.href, DATA_DATABASE_URL: data.href };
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
