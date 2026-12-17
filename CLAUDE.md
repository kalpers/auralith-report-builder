# Auralith Report Builder

Self-hosted drag-and-drop report builder for PostgreSQL, SQL Server and Snowflake (never run on a real account). Read `README.md` first: it has the commands, the folders and the decisions.

## Rules
- Wrong numbers are the worst bug here. A change to `src/modules/query` needs an integration test that compares with SQL written by hand.
- Names in SQL come only from the model, through `quote()`. Values are always parameters.
- What differs between kinds of databases goes in `query/*-dialect.ts` (the SQL) or `sources/engines` (connections, reading the tables, error codes). Nothing else may depend on PostgreSQL, except report storage. A change to either also needs `npm run test:sqlserver` and `npm run test:snowflake`.
- Problems a person can fix throw `ReportError`, with a message in plain words. It is shown to them as written.
- `src/modules/{model,query/formula,query/compile,reports,ask,accounts/roles}` also run in the browser: no database or Node imports there, except `store.ts`. The same goes for the dialects in `query`.
- Log unexpected errors through `logError()`, never `console.error(error)`: database errors carry the values people typed or stored.
- Reach a report's database only through `openSource()` (or `openForReports()`, in `runQuery`), and never leave the `source` out of a query: two databases can have the same table names.
- Whatever runs compiled SQL must first run its `checks`, in the same snapshot, through `readChecked()`: the values an added link relies on may have started to repeat.
- Answers are kept in `query/answers.ts`, by the compiled SQL and all its values. Check access and compile first, every time. Whatever else decides an answer goes in the key. Never write answers to disk. Tests that change data turn this off with `keepMinutes: 0`.
- Saved database passwords only leave `src/modules/sources` to open a connection. A changed server needs the password typed again.
- Names given to fields are labels for people. Reports, formulas and SQL keep the database's own names.
- Offer fields to choose from only through `offeredTables()`. Look up and join fields with the whole model, because reports may use hidden ones.
- React components never touch the database. `process.env` is read only in `src/config/`.
- The report format is saved data. Additions must be optional, or raise `version` and convert old reports.
- Chart colors are checked for color blindness as an ordered set. Don't reorder or extend them. Never use two y-axes.
- Generated migrations only (`npm run db:generate`). Never edit one that has been applied.
- Every API route goes through `signedIn` or `signedInWithBody`. Only signing in and opening an invitation are open. A new route needs a permission test in `tests/integration/access.test.ts`.
- Decide access with `src/modules/accounts/roles.ts`, never by comparing role names elsewhere.
- Whatever changes accounts, access, sharing or databases calls `record()` in the same transaction. Entries never hold passwords, links, or names of private reports.
- Viewers may only query through `limitToReport`. Anything new that reads report data must use it too.
- Report data is only read for a person, through `runQuery`, which adds their row rules. A rule is never skipped like a filter: what it can't limit is refused.
- Keep the app bound to 127.0.0.1, behind an HTTPS proxy when shared, and keep the checks in `src/proxy.ts`.

## Conventions
The same as the other Auralith projects: files `kebab-case.ts`, types `PascalCase`, functions `camelCase`, database `snake_case`, UUID keys, `TIMESTAMPTZ` instants. Ports: web 3300, PostgreSQL 5435, SQL Server for tests 5436, Snowflake stand-in 5437. Run tests in PowerShell.
