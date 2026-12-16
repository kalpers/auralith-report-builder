import { signedInWithBody } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { addLink } from "@/modules/sources/links";
import { tableLinkSchema } from "@/modules/sources/rules";

export const POST = (request: Request) => signedInWithBody(request, tableLinkSchema, addLink, requireAdmin);
