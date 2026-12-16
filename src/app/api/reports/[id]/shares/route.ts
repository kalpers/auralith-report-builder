import { z } from "zod";

import { idFrom, signedIn, signedInWithBody, type IdContext } from "@/http/json";
import { EVERYONE } from "@/modules/accounts/roles";
import { getSharing, setSharing } from "@/modules/reports/store";

const schema = z.object({
  everyone: z.enum(EVERYONE),
  shares: z.array(z.object({ userId: z.uuid(), canEdit: z.boolean() })).max(500),
});

export const GET = (request: Request, context: IdContext) => signedIn(request, async (person) => getSharing(person, await idFrom(context)));

export const PUT = (request: Request, context: IdContext) =>
  signedInWithBody(request, schema, async (body, person) => setSharing(person, await idFrom(context), body));
