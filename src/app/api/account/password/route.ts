import { z } from "zod";

import { signedInWithBody } from "@/http/json";
import { sessionSecret } from "@/http/session";
import { changePassword } from "@/modules/accounts/sign-in";

const schema = z.object({ oldPassword: z.string().max(1000), newPassword: z.string().max(1000) });

export const POST = (request: Request) =>
  signedInWithBody(request, schema, async ({ oldPassword, newPassword }, person) =>
    changePassword(person, (await sessionSecret())!, oldPassword, newPassword),
  );
