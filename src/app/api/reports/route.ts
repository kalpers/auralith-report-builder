import { z } from "zod";

import { signedInWithBody } from "@/http/json";
import { reportNameSchema } from "@/modules/reports/definition";
import { createReport } from "@/modules/reports/store";

export const POST = (request: Request) =>
  signedInWithBody(request, z.object({ name: reportNameSchema }), async ({ name }, person) => ({ id: await createReport(person, name) }));
