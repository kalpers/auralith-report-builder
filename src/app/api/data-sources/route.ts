import { signedInWithBody } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { dataSourceSchema } from "@/modules/sources/rules";
import { addSource } from "@/modules/sources/sources";

export const POST = (request: Request) => signedInWithBody(request, dataSourceSchema, addSource, requireAdmin);
