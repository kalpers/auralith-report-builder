export const E2E_DATABASE = "auralith_reports_e2e";
export const BASE_URL = "http://localhost:3302";
/** Not in test-results, which Playwright empties while the server starts. */
export const ERROR_LOG = "logs/e2e-errors.log";
/** Only for the passwords in the browser tests' database. */
export const DATA_SOURCE_KEY = "cd".repeat(32);
/** A made-up account that exists only in the browser tests' database. */
export const ADMIN = { name: "Ada Admin", email: "ada@example.test", password: "wooden lamp by the sea" };
