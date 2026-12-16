import { z } from "zod";

import { signedInWithBody } from "@/http/json";
import { requireBuilder } from "@/http/session";
import { getModel } from "@/modules/query/run";
import { dataSourceIdSchema } from "@/modules/reports/definition";

/** The fields of a database, read again from it. */
export const POST = (request: Request) =>
  signedInWithBody(request, z.object({ dataSourceId: dataSourceIdSchema }), ({ dataSourceId }) => getModel(dataSourceId, true), requireBuilder);
