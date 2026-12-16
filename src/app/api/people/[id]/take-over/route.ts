import { idFrom, signedIn, type IdContext } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { takeOverReports } from "@/modules/accounts/people";

export const POST = (request: Request, context: IdContext) => signedIn(request, async (admin) => takeOverReports(await idFrom(context), admin.id), requireAdmin);
