import { z } from "zod";

import { signedInWithBody } from "@/http/json";
import { dataSourceIdSchema, reportNameSchema } from "@/modules/reports/definition";
import { createReport } from "@/modules/reports/store";

export const POST = (request: Request) =>
  signedInWithBody(request, z.object({ name: reportNameSchema, dataSourceId: dataSourceIdSchema }), async ({ name, dataSourceId }, person) => ({
    id: await createReport(person, name, dataSourceId),
  }));
