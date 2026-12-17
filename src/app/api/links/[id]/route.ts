import { idFrom, signedIn, type IdContext } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { removeLink } from "@/modules/sources/links";

export const DELETE = (request: Request, context: IdContext) => signedIn(request, async (admin) => removeLink(await idFrom(context), admin), requireAdmin);
