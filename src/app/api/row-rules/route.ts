import { signedInWithBody } from "@/http/json";
import { requireAdmin } from "@/http/session";
import { addRule } from "@/modules/sources/row-rules";
import { rowRuleSchema } from "@/modules/sources/rules";

export const POST = (request: Request) => signedInWithBody(request, rowRuleSchema, addRule, requireAdmin);
