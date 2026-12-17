import { signedInWithBody } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { saveNames } from "@/modules/sources/names";
import { fieldNamesSchema } from "@/modules/sources/rules";

export const PUT = (request: Request) => signedInWithBody(request, fieldNamesSchema, saveNames, requireAdmin);
