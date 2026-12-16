import { z } from "zod";

import { idFrom, signedIn, signedInWithBody, type IdContext } from "@/http/json";
import { definitionSchema, reportNameSchema } from "@/modules/reports/definition";
import { deleteReport, saveReport } from "@/modules/reports/store";

const saveSchema = z.object({ revision: z.number().int(), name: reportNameSchema, definition: definitionSchema });

export const PUT = (request: Request, context: IdContext) =>
  signedInWithBody(request, saveSchema, async (body, person) => ({
    revision: await saveReport(person, await idFrom(context), body.revision, body.name, body.definition),
  }));

export const DELETE = (request: Request, context: IdContext) => signedIn(request, async (person) => deleteReport(person, await idFrom(context)));
