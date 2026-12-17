import { NextResponse } from "next/server";
import { z } from "zod";

import { requireStorage } from "@/db/storage-version";
import type { Person } from "@/modules/accounts/sign-in";
import { ReportError } from "@/modules/query/formula";

import { isUnreachable, logError } from "./error-log";
import { HttpError, noReport } from "./errors";
import { requirePerson } from "./session";

const MAX_BODY = 2_000_000;

/** Runs a route. Problems the person can fix come back with a message; others are logged, and come back with a code to find them by. */
async function respond(request: Request, handle: () => Promise<unknown>) {
  try {
    await requireStorage();
    return NextResponse.json((await handle()) ?? {});
  } catch (error) {
    if (error instanceof HttpError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof ReportError) return NextResponse.json({ error: error.message }, { status: 400 });
    const code = logError(error, `${request.method} ${new URL(request.url).pathname}`);
    const problem = isUnreachable(error) ? "The server can't reach a database. Is it running?" : "Something went wrong on the server.";
    return NextResponse.json({ error: `${problem} If it keeps happening, give your administrator this code: ${code}` }, { status: 500 });
  }
}

async function readBody<Schema extends z.ZodType>(request: Request, schema: Schema): Promise<z.infer<Schema>> {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new ReportError("This is too large.");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ReportError("The request isn't valid JSON.");
  }
  const body = schema.safeParse(json);
  if (!body.success) throw new ReportError(body.error.issues[0]!.message);
  return body.data;
}

/** A route for signed-in people. `allow` decides who, and runs before anything else is read. */
export const signedIn = (request: Request, handle: (person: Person) => Promise<unknown>, allow: () => Promise<Person> = requirePerson) =>
  respond(request, async () => handle(await allow()));

export const signedInWithBody = <Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
  handle: (body: z.infer<Schema>, person: Person) => Promise<unknown>,
  allow: () => Promise<Person> = requirePerson,
) => respond(request, async () => {
  const person = await allow();
  return handle(await readBody(request, schema), person);
});

/** A route anyone may call: only signing in and opening an invitation. */
export const openWithBody = <Schema extends z.ZodType>(request: Request, schema: Schema, handle: (body: z.infer<Schema>) => Promise<unknown>) =>
  respond(request, async () => handle(await readBody(request, schema)));

export type IdContext = { params: Promise<{ id: string }> };

export async function idFrom({ params }: IdContext) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) throw noReport();
  return id;
}
