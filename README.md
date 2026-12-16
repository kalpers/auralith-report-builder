# Auralith Report Builder

A self-hosted report builder for PostgreSQL. Drag fields onto a page, and it picks a chart, writes the SQL and keeps the numbers right.

**Status: early version (0.1), with accounts and sharing. It only answers on this computer until you put an HTTPS proxy in front of it.**

## Start

Needs Node 26 and Docker.

```
npm ci
npm run env:create            # makes .env with random local passwords
docker compose up -d --wait   # PostgreSQL 17 on port 5435
npm run db:setup              # report storage, sample data and a sample report
npm run admin:link -- --email you@example.com --name "Your Name"   # a link to choose your password
npm run dev                   # http://localhost:3300
```

The first administrator becomes the owner of the reports made before there were accounts. Locked out? Run `admin:link` again with the same address.

`db:setup` is safe to repeat. It replaces the sample data and leaves reports alone.

### Try it in Docker

Runs the built app in a container, beside the development server and with the same reports and accounts. It's for testing on this computer, not for sharing with others.

```
npm run docker:up      # builds the image, runs db:setup, then http://localhost:3301
npm run docker:admin -- --email you@example.com --name "Your Name"   # only if you have no account yet
npm run docker:stop    # stops the app and leaves PostgreSQL running
```

It needs `.env` but not `npm ci`. Run `docker:up` again after changing the code. If it doesn't start, look at `docker compose logs setup app`.

### Report on your own database

Set `DATA_DATABASE_URL` in `.env` to it, and restart. Use a role that can only read:

```sql
create role report_reader login password '...';
grant usage on schema public to report_reader;
grant select on all tables in schema public to report_reader;
```

In Docker, `127.0.0.1` means the container. For a database on this computer, use `host.docker.internal` as its address.

The fields come from the tables and views this role can read. Tables can be combined where a foreign key links them.

### Let others in

1. Put a reverse proxy with HTTPS on the same computer, sending requests to `127.0.0.1:3300` and keeping the `Host` header.
2. Set `APP_BASE_URL` in `.env` to the address people will use, such as `https://reports.example.com`. The app refuses any other.
3. Build and start it with `npm run build` and `npm start`.
4. Invite people on the People page. It makes a link for you to send, because the app doesn't send email.

### Back up and restore

```
npm run backup                              # saves all accounts and reports to a new file in backups/
npm run restore -- backups/<file>.dump      # puts them back
```

- Make a backup before each update of the app, and keep copies on another disk. Nothing makes or deletes backups for you.
- The file holds email addresses, password hashes and filter values. It isn't encrypted, so keep it as safe as the database. Only restore files you made yourself: restoring runs what is in them.
- It doesn't hold `.env` or the data you report on. Back up your own database separately.
- A restore replaces everything, so later changes to passwords, roles and turned-off accounts are gone too. Everyone has to sign in again, and unused invitations need a new link.
- The data a restore replaces is first saved as `backups/before-restore-<time>.dump`. Restore that file to undo it. If a restore fails, nothing changes.
- For a new computer: follow Start up to `docker compose up`, then run `restore` in place of `db:setup`. To get the sample data as well, run `db:setup` after it.

Both run inside the PostgreSQL container, so they only work when your reports are stored there. You can keep using the app during a backup. During a restore, changes people are still making can be lost.

### When something goes wrong

An unexpected error shows the person a code. Search for that code in `logs/errors.log`: it says when and where the error happened, and what the database answered. In Docker, use `docker compose logs app` instead.

- The log keeps the SQL, but not the values in it, email addresses or the secrets in links. Look through it before you send it to anyone, because names of tables and columns are in it.
- The terminal, and so the Docker log, also shows Next.js's own copy of each failed page. That copy can hold values, so share the file instead.
- It also holds the errors of failed pages. Mistakes a person can fix, such as a wrong formula, are only shown to them. Errors inside the browser aren't logged.
- At 5 MB it moves to `errors.log.old`, which replaces the one before. You can delete both at any time.
- To keep it elsewhere, set `ERROR_LOG` in `.env` to another file. Leave it empty to only use the terminal.

## Who can do what

| Role | |
|---|---|
| **Viewer** | Opens reports shared with them, and can filter, drill down, explain changes and download what they show |
| **Builder** | Makes and shares reports. Can query everything the report database role can read. |
| **Administrator** | A builder who also manages people. Doesn't see private reports. Can take over the reports of an account that is turned off or is a viewer. |

New reports are private. The owner can share one with people or with everyone, to view or to edit. Only the owner can share or delete it.

Viewers are held to the report by the server. A query has to name a saved visual, can only use its fields and values, and always gets the saved filters. Two things to know: viewers can combine any fields on the same page, and the report they receive includes its filter values and measure formulas. Don't hide secrets in those.

## What it does

| | |
|---|---|
| **Design by dragging** | Drop a field on the page for a new visual, or on a visual to add to it. Move and resize with snapping and guides. Undo, copy, arrow keys, automatic saving. |
| **Visuals** | Column, bar, line, area, donut, scatter, number card, table, matrix, slicer, text |
| **Measures** | Reusable formulas such as `([Revenue] - [Cost]) / [Revenue]`, checked as you type with a live result |
| **Explore** | Click a mark to filter the page, drill down, slicers, page and visual filters |
| **Describe a visual** | Type "monthly revenue by region". It matches words to field names on the spot, with no AI service, and says which words it didn't understand. |
| **Explain a change** | Pick a month and see which regions, channels or products moved it most |
| **Open SQL** | Every visual shows the query behind it |
| **Share** | Accounts, private and shared reports, view or edit access, present mode, print or PDF of one page or all, CSV, dark mode, a phone layout for reading |

## How it works

```text
Browser (designer) --> Next.js --> auralith_reports   accounts, and reports as validated JSON
                          |
                          +------> your database      SELECT only, 15 second limit
```

| Folder | Holds |
|---|---|
| `src/modules/model` | Reads tables, columns and foreign keys from the PostgreSQL catalog |
| `src/modules/query` | Formula parser, SQL compiler, query runner, change explainer |
| `src/modules/reports` | The report format, and the rules for adding fields and picking charts |
| `src/modules/accounts` | Roles and access rules, sign-in, people |
| `src/http` | Sessions, the error log, and the helpers every API route goes through |
| `src/modules/ask` | Turns typed words into a visual |
| `src/components/designer` | The designer |
| `src/db`, `src/cli` | Connections, schema, sample data, setup, backup and restore |

Decisions worth knowing:

- **No double counting.** Each total runs over its own table and joins only towards the "one" side of a foreign key. Totals from different tables are worked out apart and then lined up. A split that would repeat rows is refused with a reason.
- **Totals come from the database.** Averages and ratios can't be added up from rows, so tables ask for their total row separately.
- **Filters never lie.** When a filter can't reach a value, the visual says so.
- **One axis for each unit.** Values in different units get separate panels, never a second axis.
- **Accounts.** Passwords are hashed with Argon2id. Sessions and links are random, and only their hashes are stored. A hidden report answers the same as a missing one.
- **Safe SQL.** Names come only from the model and filter values are always parameters. The connection is read only, and the role should be too.

## Check

```
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration      # needs db:setup; compares with SQL written by hand, and tries every route without permission
npm run test:e2e              # needs db:setup; builds, then clicks through the app in Edge
npm run build
```

Accounts and reports made by tests go to their own databases, `auralith_reports_test` and `auralith_reports_e2e`.

## Not built yet

Single sign-on, two-step sign-in, an audit log, rules for which rows each person sees, sending email, links between tables without foreign keys, other databases.

License: AGPL-3.0.
