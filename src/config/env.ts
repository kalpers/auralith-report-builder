import { loadEnvConfig } from "@next/env";
import { z } from "zod";

const schema = z.object({
  APP_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATA_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  APP_BASE_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3300"),
});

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
