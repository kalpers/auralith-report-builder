import { idFrom, signedIn, signedInWithBody, type IdContext } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { changeRule, removeRule } from "@/modules/sources/row-rules";
import { rowRuleChangeSchema } from "@/modules/sources/rules";

export const PUT = (request: Request, context: IdContext) =>
  signedInWithBody(request, rowRuleChangeSchema, async (body, admin) => changeRule(await idFrom(context), body, admin), requireAdmin);
export const DELETE = (request: Request, context: IdContext) => signedIn(request, async (admin) => removeRule(await idFrom(context), admin), requireAdmin);
