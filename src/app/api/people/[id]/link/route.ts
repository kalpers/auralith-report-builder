import { idFrom, signedIn, type IdContext } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { newLink } from "@/modules/accounts/people";

export const POST = (request: Request, context: IdContext) => signedIn(request, async (admin) => ({ link: await newLink(await idFrom(context), admin) }), requireAdmin);
