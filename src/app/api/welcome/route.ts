import { z } from "zod";

import { openWithBody } from "@/http/json";
import { setSession } from "@/http/session";
import { redeemLink } from "@/modules/accounts/sign-in";

const schema = z.object({ link: z.string().max(100), password: z.string().max(1000) });

export const POST = (request: Request) =>
  openWithBody(request, schema, async ({ link, password }) => setSession(await redeemLink(link, password)));
