import { idFrom, signedIn, signedInWithBody, type IdContext } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { dataSourceChangeSchema } from "@/modules/sources/rules";
import { changeSource, removeSource } from "@/modules/sources/sources";

export const PUT = (request: Request, context: IdContext) =>
  signedInWithBody(request, dataSourceChangeSchema, async (body, admin) => changeSource(await idFrom(context), body, admin), requireAdmin);

export const DELETE = (request: Request, context: IdContext) => signedIn(request, async (admin) => removeSource(await idFrom(context), admin), requireAdmin);
