import { idFrom, signedIn, type IdContext } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { newLink } from "@/modules/accounts/people";

export const POST = (_request: Request, context: IdContext) => signedIn(async () => ({ link: await newLink(await idFrom(context)) }), requireAdmin);
