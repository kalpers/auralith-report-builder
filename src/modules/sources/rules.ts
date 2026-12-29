import { z } from "zod";

import { dataSourceIdSchema } from "../reports/definition";

/** Stands for the database in .env in the address of a page. */
export const BUILT_IN = "built-in";

/** The kinds of databases people can report on. A new one needs a dialect, and a file in `engines`. */
export const ENGINES = ["postgres", "sqlserver", "snowflake"] as const;
export type Engine = (typeof ENGINES)[number];
export const ENGINE_NAMES: Record<Engine, string> = { postgres: "PostgreSQL", sqlserver: "SQL Server", snowflake: "Snowflake" };

/** "encrypt" hides the traffic, and "verify" also makes sure it is the right server. */
export const TLS_MODES = ["off", "encrypt", "verify"] as const;
export type TlsMode = (typeof TLS_MODES)[number];

/** How long answers are kept, unless someone chooses another time. */
export const USUAL_KEEP_MINUTES = 5;
export const MOST_KEEP_MINUTES = 1440;

const short = (what: string, max: number) => z.string(`Enter ${what}.`).trim().min(1, `Enter ${what}.`).max(max, `That is too long for ${what}.`);
// The most SQL Server allows. PostgreSQL allows 63.
const named = (what: string) => short(what, 128);

const sourceFields = z.object({
  engine: z.enum(ENGINES, "Choose the kind of database."),
  name: short("a name", 80),
  host: short("the server's address", 253).regex(/^[\w.-]+$/, "Give the server's address without a port, instance name or https://, such as db.example.com."),
  port: z.coerce.number("Enter a port number.").int("Enter a port number.").min(1, "Enter a port number.").max(65_535, "Port numbers go up to 65535."),
  database: named("the database's name"),
  username: named("the user name"),
  /** For Snowflake, the private key. */
  password: z.string().min(1, "Enter the password.").max(10_000),
  tls: z.enum(TLS_MODES),
  /** Only for Snowflake. */
  warehouse: z.string().trim().max(255).optional(),
  role: z.string().trim().max(255).optional(),
  /** 0: never. Empty: as it was, or the usual time for a new database. */
  keepMinutes: z.coerce.number("Choose how long to keep answers.").int("Choose how long to keep answers.").min(0, "Choose how long to keep answers.").max(MOST_KEEP_MINUTES, "Answers can be kept for a day at most.").optional(),
});

/** A key goes to this address, so it has to be Snowflake's. */
const SNOWFLAKE = /^[a-z0-9][a-z0-9_.-]*\.snowflakecomputing\.(com|cn)$/i;

function fitsEngine({ engine, host, port, tls, warehouse }: z.infer<typeof sourceFields>, context: z.RefinementCtx) {
  if (engine !== "snowflake") return;
  const refuse = (message: string) => context.addIssue({ code: "custom", message });
  if (!SNOWFLAKE.test(host)) refuse("Give the account's address, such as myorg-myaccount.snowflakecomputing.com.");
  if (port !== 443 || tls !== "verify") refuse("Snowflake is always reached on port 443, with its certificate checked.");
  if (!warehouse) refuse("Enter the warehouse that runs the queries.");
}

export const dataSourceSchema = sourceFields.superRefine(fitsEngine);
export type DataSourceInput = z.infer<typeof dataSourceSchema>;

/** Without a password, the saved one stays. */
export const dataSourceChangeSchema = sourceFields.extend({ password: z.string().max(10_000) }).superRefine(fitsEngine);

const part = z.string("Choose the tables and columns to link.").min(1, "Choose the tables and columns to link.").max(200);

/** Many rows of `from` match one row of `to`, on every pair of columns. */
export const tableLinkSchema = z.object({
  dataSourceId: dataSourceIdSchema,
  from: part,
  to: part,
  columns: z.array(z.tuple([part, part])).min(1, "Choose the columns that match.").max(4, "A link can use up to 4 pairs of columns."),
  /** Empty text never matches, as a blank never does. */
  ignoreEmpty: z.boolean().default(false),
});
export type TableLinkInput = z.input<typeof tableLinkSchema>;

const line = (what: string, max: number) =>
  z.string().trim().max(max, `Keep ${what} under ${max} characters.`).regex(/^\P{Cc}*$/u, `Write ${what} on one line.`);
export const LONGEST_LABEL = 80;
export const LONGEST_DESCRIPTION = 300;

/** Only the fields that changed. Without a column, it is about the table. */
export const fieldNamesSchema = z.object({
  dataSourceId: dataSourceIdSchema,
  fields: z
    .array(z.object({
      table: z.string().min(1).max(200),
      column: z.string().min(1).max(200).nullable(),
      label: line("a name", LONGEST_LABEL),
      description: line("a description", LONGEST_DESCRIPTION),
      hidden: z.boolean(),
    }))
    .min(1, "Nothing has changed.")
    .max(2000, "Save at most 2,000 changes at once."),
});
export type FieldNamesInput = z.infer<typeof fieldNamesSchema>;

const ruleChange = {
  values: z.array(z.string().max(2000).nullable()).min(1, "Choose at least one value this person may see.").max(1000, "A rule can list up to 1,000 values."),
  openTables: z.array(z.string().min(1).max(200)).max(5000),
};
/** Who a rule is for and which field it uses stay the same. */
export const rowRuleChangeSchema = z.object(ruleChange);
export type RowRuleChange = z.infer<typeof rowRuleChangeSchema>;

const field = z.string("Choose a field.").min(1, "Choose a field.").max(200);
export const rowRuleSchema = z.object({ dataSourceId: dataSourceIdSchema, userId: z.uuid("Choose a person."), table: field, column: field, ...ruleChange });
export type RowRuleInput = z.infer<typeof rowRuleSchema>;
