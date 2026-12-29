# Auralith Report Builder

A self-hosted report builder for PostgreSQL, SQL Server and (untested) Snowflake. Drag fields onto a page, and it picks a chart, writes the SQL and keeps the numbers right.

**Status: early version (0.1), with accounts and sharing. It only answers on this computer until you put an HTTPS proxy in front of it.**

## Start

Needs Node 26 and Docker.

```
npm ci
npm run env:create            # makes .env with random local passwords, or adds a key that is missing
docker compose up -d --wait   # PostgreSQL 17 on port 5435
npm run db:setup              # report storage, sample data and a sample report
npm run admin:link -- --email you@example.com --name "Your Name"   # a link to choose your password
npm run dev                   # http://localhost:3300
```

The first administrator becomes the owner of the reports made before there were accounts. Locked out? Run `admin:link` again with the same address.

`db:setup` is safe to repeat. It replaces the sample data and leaves reports alone.

Updating from an earlier version? Run `npm run env:create` and then `npm run db:setup`. If you forget the second one, the app says so.

### Try it in Docker

Runs the built app in a container, beside the development server and with the same reports and accounts. It's for testing on this computer, not for sharing with others.

```
npm run docker:up      # builds the image, runs db:setup, then http://localhost:3301
npm run docker:admin -- --email you@example.com --name "Your Name"   # only if you have no account yet
npm run docker:stop    # stops the app and leaves PostgreSQL running
```

It needs `.env` but not `npm ci`. Run `docker:up` again after changing the code. If it doesn't start, look at `docker compose logs setup app`.

### Report on your own databases

PostgreSQL always stores the accounts and reports. The data you report on can be in PostgreSQL, SQL Server or Snowflake, and stays there.

**Only using PostgreSQL for storage?** Empty `DATA_DATABASE_URL` in `.env`, so it says `DATA_DATABASE_URL=`, and restart. The sample then disappears from the app, and `db:setup` no longer loads it. Reports made on it stay, but show a message until you put the address back. The support sample is a database like any other: remove it on the Databases page, once no report uses it.

Administrators add them on the Databases page. The connection is tried before it is saved. Use a role that can only read:

```sql
create role report_reader login password '...';
grant usage on schema public to report_reader;
grant select on all tables in schema public to report_reader;
```

For SQL Server, choose that kind and use a login like this, in the database to report on:

```sql
create login report_reader with password = '...';
create user report_reader for login report_reader;
grant select on schema::dbo to report_reader;   -- for each schema to report on
```

- **SQL Server can't make a connection read only**, as PostgreSQL does for this app. The app only sends SELECT, but what really protects your data is a login that can't write. The app warns you about one that can.
- It needs a user name and password, and a port. Windows and Microsoft Entra sign-in don't work, and neither do instance names such as `SERVER\SQLEXPRESS`.
- Texts that your database treats as equal, such as `West` and `west`, count as one.
- Table links can't join `varchar` to `nvarchar` in databases with an older collation (`SQL_...`), because the two compare differently.
- A query with an unchecked table link takes a snapshot. If your database doesn't allow those (`ALLOW_SNAPSHOT_ISOLATION`), it locks the rows it reads, and changes to them wait until it is done.
- It is tested with SQL Server 2022.

### Report on Snowflake

**This has never run on a real Snowflake account**, only against a stand-in that imitates part of it. Compare its totals with your own before you rely on them, and expect that something may need fixing first.

Make a user that can only read, and sign it in with a key pair. Snowflake's own guide shows [how to make the keys](https://docs.snowflake.com/en/user-guide/key-pair-auth). The private key must not have a password of its own.

```sql
create role report_reader;
grant usage on warehouse my_warehouse to role report_reader;
grant usage on database my_database to role report_reader;
grant usage on schema my_database.public to role report_reader;   -- for each schema to report on
grant select on all tables in schema my_database.public to role report_reader;
grant select on all views in schema my_database.public to role report_reader;
create user report_reader type = service default_role = report_reader rsa_public_key = '...';
grant role report_reader to user report_reader;
```

On the Databases page, choose Snowflake and fill in the account's address (`<organization>-<account>.snowflakecomputing.com`), the warehouse, and the private key as the password.

- **Queries cost credits.** Each visual starts its own query, and so does each filter or refresh. Keeping answers longer saves queries (see "Open reports faster"). Use a small warehouse that suspends itself, and set a resource monitor in Snowflake.
- **Snowflake can't make a connection read only.** The app only sends SELECT, but what really protects your data is a role that can't write.
- **Snowflake doesn't enforce keys.** A primary key there can hold the same value twice, which would count totals twice. So each query that joins tables also checks them, and shows a message instead of a wrong number. That makes queries somewhat slower.
- Names made without quotes are in capitals in Snowflake, such as `ORDER_ITEMS`. Use "Field names" to give them clearer ones.
- Foreign keys are read with a command that Snowflake doesn't document. If it isn't there, use "Table links".

In Docker, `127.0.0.1` means the container. For a database on this computer, use `host.docker.internal` as its address.

- The fields come from the tables and views this role can read. Tables can be combined where a foreign key links them, or a link you add yourself.
- **Every builder can read everything in every database you add**, unless a row rule limits them. Give the role only what builders may see. Viewers only see the reports shared with them.
- You choose the database when you make a report, and the report keeps it. One report can't combine databases.
- The database in `.env` (`DATA_DATABASE_URL`) is listed too, if there is one. It has to be PostgreSQL. To replace the sample with your own, change it and restart.
- Passwords are stored encrypted with `DATA_SOURCE_KEY` from `.env`, and are never shown again. Without that key they can't be read, and an administrator has to enter each one again.
- Turn on encryption for a database on another computer. Only "check the server's certificate" also protects against someone who pretends to be that server.

### Try SQL Server

```
npm run sqlserver:up      # SQL Server 2022 on port 5436, with the sample sales data, added to the Databases page
npm run sqlserver:stop
```

This needs about 2 GB of memory and 2.2 GB on disk. It uses Microsoft's free Developer edition, which is for testing only. Starting it accepts [Microsoft's license terms](https://go.microsoft.com/fwlink/?linkid=857698).

### Link tables without foreign keys

Many databases don't say which tables belong together. On the Databases page, choose "Table links" and say which columns match. To try it, link `support.tickets` to `support.departments` on `topic` in the support sample.

- A link goes from a table with many rows to one where each value occurs once. The app checks that in the data and refuses the link otherwise, because totals would count twice.
- Data changes later. Unless the database itself keeps those values unique, each query to it checks them again, and shows a message instead of a wrong number. A unique index makes that check unnecessary.
- A link counts at once for every report on that database, and filters can reach more visuals through it. It never replaces a way that foreign keys or older links already lead.
- Rows without a match stay in the totals, under blank.
- Some databases store empty text where others leave a blank. Choose "Ignore empty text" when you add a link, and empty text or only spaces never match, just as blanks never do. To change this for a link, remove it and add it again.

### Give fields clear names

On the Databases page, choose "Field names" to rename, describe or hide tables and columns. To try it, call `unit_price` in the sample "Price per item".

- A name counts at once for every report on that database, and for describing a visual in words. Titles that someone typed stay as they are.
- Only what people see changes. Reports, formulas and SQL keep the names in the database, so renaming never breaks a report. Point at a field in the designer to see its description and its name in the database.
- Hidden fields are no longer offered. Reports and measures that already use them go on working.
- **Hiding keeps nothing secret.** A builder can still use a hidden field in a formula. Take it away from the database role instead.
- Two fields of one table can't have the same name, unless one is hidden. The same goes for two tables.

### Limit which rows someone sees

On the Databases page, choose "Row rules" to let a person see only some rows, such as those of their own region. To try it, limit someone to one value of Regions: Region in the sample.

- **People without a rule see everything** in the reports they can open. Add the rule before you share a report with someone new.
- A rule counts in every report on that database, also in lists of values, explanations and the questions of builders. The report says that part of the data is left out, on screen and on paper. A CSV file doesn't say so.
- It limits every table that leads to its field through foreign keys or table links, the same way reports join them. With several rules, a row has to fit them all. Rows where the field is blank only show if you choose (blank).
- Tables that don't lead there can't be limited. A visual that counts or lists them on their own shows a message, unless you tick the table in the rule. Joined to rows the person may see, they show what belongs to those rows.
- If a link, table or field that a rule needs disappears, the person gets a message, never more data.
- Rules aren't for administrators, who can remove them. Filters and formulas saved in a report can still be read by the people it is shared with.

### Open reports faster

Answers are kept for 5 minutes, so opening a report again, or sharing it with others, doesn't run every query again. Each report says when its numbers were read, and has a button to refresh them.

- Choose another time for each database on the Databases page, up to 1 hour, or turn it off. For the database in `.env`, set `DATA_KEEP_MINUTES` and restart.
- **Changes in your data can take that long to show.** Visuals on one page can be read at different times too. The report then shows both the oldest and the newest time. After a refresh they all come from that moment or later.
- A kept answer only goes to people who may see the same rows. Access and row rules are checked each time, so a change to those counts at once. So do changes to table links and to the database's settings.
- The check for repeated values belongs to the answer, and is kept with it.
- Answers are only in the app's memory, up to about 100 MB, and never on disk. Restarting the app forgets them.

### See who did what

Administrators have an Activity page. It lists who signed in, wrong passwords, and who changed accounts, databases, table links, field names, row rules and sharing. Search it for a person or a word.

- A change and its entry are saved together, so there is never one without the other. Entries keep names as they were at the time.
- It doesn't record who opens, edits, queries or downloads a report. A deleted report is only named if it was shared, because private reports are hidden from administrators.
- It names people and, for row rules, up to ten of the values someone may see. Passwords and links are never in it. A try to sign in with an address that has no account isn't recorded.
- Nobody can change or delete entries in the app, and nothing removes old ones. Someone who can write to the database can still do both.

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
- The file holds email addresses, password hashes, encrypted database passwords and filter values. It isn't encrypted, so keep it as safe as the database. Only restore files you made yourself: restoring runs what is in them.
- It doesn't hold `.env` or the data you report on. Keep a copy of `DATA_SOURCE_KEY` too, but somewhere else: together they give access to your databases. Back up your own database separately.
- A restore replaces everything, so later changes to passwords, roles, row rules and turned-off accounts are gone too. So are later entries in the activity log, which gets one about the restore. Everyone has to sign in again, and unused invitations need a new link.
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
| **Builder** | Makes and shares reports. Can query everything in every database that was added, within their row rules. |
| **Administrator** | A builder who also manages people and databases, and sees the activity log. Doesn't see private reports. Can take over the reports of an account that is turned off or is a viewer. |

New reports are private. The owner can share one with people or with everyone, to view or to edit. Only the owner can share or delete it.

Builders can copy any report they can open. The copy is private and theirs, and stays when the first report changes, is deleted or is no longer shared with them.

Viewers are held to the report by the server. A query has to name a saved visual, can only use its fields and values, and always gets the saved filters. Two things to know: viewers can combine any fields on the same page, and the report they receive includes its filter values and measure formulas. Don't hide secrets in those.

## What it does

| | |
|---|---|
| **Design by dragging** | Drop a field on the page for a new visual, or on a visual to add to it. Or press + on a box and search for the field. Move and resize with snapping and guides. Undo, copy, arrow keys, automatic saving. |
| **Visuals** | Column, bar, line, area, donut, scatter, number card, table, matrix, pivot table, slicer, text |
| **Matrix and pivot table** | Several fields down the side and across the top, with several values. A matrix nests its rows, which open and close, with subtotals. A pivot table gives each field its own column. Switch between them at any time. |
| **Measures** | Reusable formulas such as `([Revenue] - [Cost]) / [Revenue]`, checked as you type with a live result |
| **Explore** | Click a mark to filter the page, drill down, slicers, page and visual filters. All filters have to hold, except in an "any of these" group, where one match is enough. |
| **Describe a visual** | Type "monthly revenue by region". It matches words to field names on the spot, with no AI service, and says which words it didn't understand. |
| **Explain a change** | Pick a month and see which regions, channels or products moved it most |
| **Open SQL** | Every visual shows the query behind it |
| **Share** | Accounts, private and shared reports, view or edit access, present mode, print or PDF of one page or all, CSV, dark mode, a phone layout for reading |

## How it works

```text
Browser (designer) --> Next.js --> auralith_reports   accounts, and reports as validated JSON
                          |
                          +------> your databases     PostgreSQL, SQL Server or Snowflake, SELECT only, 15 second limit
```

| Folder | Holds |
|---|---|
| `src/modules/model` | The tables, columns and links of a database, with your own links and names added |
| `src/modules/query` | Formula parser, SQL compiler, query runner, change explainer |
| `src/modules/sources/engines` | Connects to PostgreSQL, SQL Server or Snowflake, and reads their tables, columns and foreign keys |
| `src/modules/reports` | The report format, and the rules for adding fields and picking charts |
| `src/modules/accounts` | Roles and access rules, sign-in, people |
| `src/modules/audit` | The activity log: who did what |
| `src/modules/sources` | The databases people report on, their passwords, the links between their tables, the names of their fields, and who sees which rows |
| `src/http` | Sessions, the error log, and the helpers every API route goes through |
| `src/modules/ask` | Turns typed words into a visual |
| `src/components/designer` | The designer |
| `src/db`, `src/cli` | Connections, schema, sample data, setup, backup and restore |

Decisions worth knowing:

- **No double counting.** Each total runs over its own table and joins only towards the "one" side of a foreign key or link. Totals from different tables are worked out apart and then lined up. A split that would repeat rows is refused with a reason.
- **Totals come from the database.** Averages and ratios can't be added up from rows, so tables ask for their total row separately.
- **Filters never lie.** When a filter can't reach a value, the visual says so. An "any of these" group with a field that can't reach it is left out whole, because the rest of the group would hide rows that may match.
- **Row rules close, never open.** They are part of every query a person runs. A table they can't limit is refused unless an administrator opened it.
- **One axis for each unit.** Values in different units get separate panels, never a second axis.
- **Accounts.** Passwords are hashed with Argon2id. Sessions and links are random, and only their hashes are stored. A hidden report answers the same as a missing one.
- **Kept answers stay honest.** They are found by the finished SQL and all its values, which include the person's row rules. They belong to one set of database settings, and say when they were read.
- **Databases never mix.** Every question to the server names its database or its saved visual, and answers are kept by that.
- **Safe SQL.** Names come only from the model and filter values are always parameters. The connection is read only where the database can enforce it, and the role always should be.
- **Exact on every database.** SQL Server and Snowflake round decimals silently when a calculation needs many digits. The app works out beforehand whether one fits, and otherwise uses floating point.

## Check

```
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration      # needs db:setup; compares with SQL written by hand, and tries every route without permission
npm run test:sqlserver        # needs sqlserver:up; compares SQL Server with PostgreSQL, and with SQL written by hand
npm run test:snowflake        # needs snowflake:stand-in and db:setup; the same for Snowflake, but on a stand-in
npm run test:e2e              # needs db:setup; builds, then clicks through the app in Edge
npm run build
```

The stand-in is [fakesnow](https://github.com/tekumara/fakesnow), in a container on port 5437. It runs the SQL on another database, so passing there doesn't prove that Snowflake gives the same.

Accounts and reports made by tests go to their own databases, `auralith_reports_test` and `auralith_reports_e2e`.

## Not built yet

Single sign-on, two-step sign-in, sending email, other databases. Snowflake still has to be tried on a real account.

License: AGPL-3.0.
