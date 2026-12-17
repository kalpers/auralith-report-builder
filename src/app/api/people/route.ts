import { z } from "zod";

import { signedInWithBody } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { invite } from "@/modules/accounts/people";
import { ROLES } from "@/modules/accounts/roles";
import { emailSchema, personNameSchema } from "@/modules/accounts/rules";

const schema = z.object({ email: emailSchema, name: personNameSchema, role: z.enum(ROLES) });

export const POST = (request: Request) => signedInWithBody(request, schema, async (body, admin) => ({ link: await invite(body, admin) }), requireAdmin);
