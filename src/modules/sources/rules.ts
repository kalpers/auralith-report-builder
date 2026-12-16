import { z } from "zod";

/** "encrypt" hides the traffic, and "verify" also makes sure it is the right server. */
export const TLS_MODES = ["off", "encrypt", "verify"] as const;
export type TlsMode = (typeof TLS_MODES)[number];

const short = (what: string, max: number) => z.string(`Enter ${what}.`).trim().min(1, `Enter ${what}.`).max(max, `That is too long for ${what}.`);
// PostgreSQL cuts longer names off.
const named = (what: string) => short(what, 63);

export const dataSourceSchema = z.object({
  name: short("a name", 80),
  host: short("the server's address", 253).regex(/^[\w.-]+$/, "Give the server's address without a port or https://, such as db.example.com."),
  port: z.coerce.number("Enter a port number.").int("Enter a port number.").min(1, "Enter a port number.").max(65_535, "Port numbers go up to 65535."),
  database: named("the database's name"),
  username: named("the user name"),
  password: z.string().min(1, "Enter the password.").max(1000),
  tls: z.enum(TLS_MODES),
});
export type DataSourceInput = z.infer<typeof dataSourceSchema>;

/** Without a password, the saved one stays. */
export const dataSourceChangeSchema = dataSourceSchema.extend({ password: z.string().max(1000) });
