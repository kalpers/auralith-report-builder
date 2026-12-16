import { loadEnvConfig } from "@next/env";
import { vi } from "vitest";

import { resetTestDatabase, testDatabaseUrl } from "../database";

/** Accounts and reports made by tests go to their own database, never next to real ones. */
const TEST_DATABASE = "auralith_reports_test";

const appUrl = loadEnvConfig(process.cwd()).combinedEnv.APP_DATABASE_URL!;
await resetTestDatabase(appUrl, TEST_DATABASE);

vi.stubEnv("APP_DATABASE_URL", testDatabaseUrl(appUrl, TEST_DATABASE));
vi.stubEnv("ERROR_LOG", "test-results/integration-errors.log");
vi.stubEnv("DATA_SOURCE_KEY", "ab".repeat(32));
vi.stubEnv("APP_BASE_URL", "http://localhost:3300");
