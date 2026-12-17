import { idFrom, signedIn, signedInWithBody, type IdContext } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { changeRule, removeRule } from "@/modules/sources/row-rules";
import { rowRuleChangeSchema } from "@/modules/sources/rules";

export const PUT = (request: Request, context: IdContext) =>
  signedInWithBody(request, rowRuleChangeSchema, async (body) => changeRule(await idFrom(context), body), requireAdmin);
export const DELETE = (request: Request, context: IdContext) => signedIn(request, async () => removeRule(await idFrom(context)), requireAdmin);
