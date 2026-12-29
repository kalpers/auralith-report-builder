import { idFrom, signedIn, type IdContext } from "@/http/json";
import { copyReport } from "@/modules/reports/store";

export const POST = (request: Request, context: IdContext) => signedIn(request, async (person) => ({ id: await copyReport(person, await idFrom(context)) }));
