import { z } from "zod";

import { idFrom, signedInWithBody, type IdContext } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { changePerson } from "@/modules/accounts/people";
import { ROLES } from "@/modules/accounts/roles";

const schema = z.object({ role: z.enum(ROLES).optional(), disabled: z.boolean().optional() });

export const PATCH = (request: Request, context: IdContext) =>
  signedInWithBody(request, schema, async (body, admin) => changePerson(await idFrom(context), body, admin), requireAdmin);
