import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import type { ReportDefinition } from "@/modules/reports/definition";

import { EVERYONE, ROLES } from "../modules/accounts/roles";
import { AUDIT_KINDS } from "../modules/audit/kinds";
import { ENGINES, TLS_MODES, USUAL_KEEP_MINUTES } from "../modules/sources/rules";

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Always lowercase. */
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role", { enum: ROLES }).notNull(),
  /** Empty until the person opens their invitation. */
  passwordHash: text("password_hash"),
  disabledAt: instant("disabled_at"),
  createdAt: instant("created_at").notNull().defaultNow(),
});

/** Links to choose a password, for an invitation or a reset. Each person has one at most. */
export const accountLinks = pgTable("account_links", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: instant("expires_at").notNull(),
});

export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: instant("expires_at").notNull(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const signInFailures = pgTable(
  "sign_in_failures",
  { id: uuid("id").primaryKey().defaultRandom(), email: text("email").notNull(), at: instant("at").notNull().defaultNow() },
  (table) => [index("sign_in_failures_email_at_idx").on(table.email, table.at)],
);

/** Who changed what. Entries hold names as they were, so they stay true when an account or report changes. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: instant("at").notNull().defaultNow(),
    kind: text("kind", { enum: AUDIT_KINDS }).notNull(),
    actor: text("actor").notNull(),
    /** Empty: not done from an account. */
    actorEmail: text("actor_email"),
    summary: text("summary").notNull(),
  },
  (table) => [index("audit_log_at_id_idx").on(table.at, table.id)],
);

/** Databases to report on, besides the one in .env. */
export const dataSources = pgTable("data_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  engine: text("engine", { enum: ENGINES }).notNull().default("postgres"),
  host: text("host").notNull(),
  port: integer("port").notNull(),
  database: text("database").notNull(),
  username: text("username").notNull(),
  /** Encrypted with the key in .env, and only readable for this row. See modules/sources/secret-box.ts. */
  password: text("password").notNull(),
  tls: text("tls", { enum: TLS_MODES }).notNull(),
  /** Only for Snowflake. */
  warehouse: text("warehouse"),
  role: text("role"),
  /** How long answers are kept in memory. 0: never. */
  keepMinutes: integer("keep_minutes").notNull().default(USUAL_KEEP_MINUTES),
  createdAt: instant("created_at").notNull().defaultNow(),
  /** Also tells the open connections that they are out of date. */
  updatedAt: instant("updated_at").notNull().defaultNow(),
});

/** Links between tables that no foreign key joins. Many rows of `fromTable` match one row of `toTable`. */
export const tableLinks = pgTable(
  "table_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Empty: the database in .env. */
    dataSourceId: uuid("data_source_id").references(() => dataSources.id, { onDelete: "cascade" }),
    fromTable: text("from_table").notNull(),
    toTable: text("to_table").notNull(),
    columns: jsonb("columns").$type<[from: string, to: string][]>().notNull(),
    /** Empty text never matches, as a blank never does. */
    ignoreEmpty: boolean("ignore_empty").notNull().default(false),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (table) => [index("table_links_data_source_id_idx").on(table.dataSourceId)],
);

/** Names, descriptions and hiding for the tables and columns of a database. */
export const fieldNames = pgTable(
  "field_names",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Empty: the database in .env. */
    dataSourceId: uuid("data_source_id").references(() => dataSources.id, { onDelete: "cascade" }),
    /** With its schema, such as sales.orders. */
    tableKey: text("table_key").notNull(),
    /** Empty: the table itself. */
    columnName: text("column_name"),
    label: text("label").notNull(),
    description: text("description").notNull(),
    hidden: boolean("hidden").notNull(),
  },
  (table) => [unique("field_names_field_unique").on(table.dataSourceId, table.tableKey, table.columnName).nullsNotDistinct()],
);

/** Which rows of a database a person may see. Without a rule, they see all of them. */
export const rowRules = pgTable(
  "row_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Empty: the database in .env. */
    dataSourceId: uuid("data_source_id").references(() => dataSources.id, { onDelete: "cascade" }),
    tableKey: text("table_key").notNull(),
    columnName: text("column_name").notNull(),
    values: jsonb("values").$type<(string | null)[]>().notNull(),
    /** Tables that don't lead to this field, and are shown in full. Others are refused. */
    openTables: jsonb("open_tables").$type<string[]>().notNull(),
  },
  (table) => [unique("row_rules_field_unique").on(table.userId, table.dataSourceId, table.tableKey, table.columnName).nullsNotDistinct()],
);

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    definition: jsonb("definition").$type<ReportDefinition>().notNull(),
    /** Goes up by one on each save, so a save based on an old copy is refused. */
    revision: integer("revision").notNull().default(1),
    /** Empty only for reports made before the first account. The first administrator gets those. */
    ownerId: uuid("owner_id").references(() => users.id),
    /** Empty: the database in .env. It stays the same for the life of the report. */
    dataSourceId: uuid("data_source_id").references(() => dataSources.id),
    /** What everyone with an account may do. */
    everyone: text("everyone", { enum: EVERYONE }).notNull().default("none"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (table) => [index("reports_updated_at_idx").on(table.updatedAt), index("reports_owner_id_idx").on(table.ownerId), index("reports_data_source_id_idx").on(table.dataSourceId)],
);

export const reportShares = pgTable(
  "report_shares",
  {
    reportId: uuid("report_id").notNull().references(() => reports.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    canEdit: boolean("can_edit").notNull(),
  },
  (table) => [primaryKey({ columns: [table.reportId, table.userId] }), index("report_shares_user_id_idx").on(table.userId)],
);
