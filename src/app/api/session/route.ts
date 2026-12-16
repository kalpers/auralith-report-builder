import { z } from "zod";

import { openWithBody, signedIn } from "@/http/json";
import { clearSession, sessionSecret, setSession } from "@/http/session";
import { signIn, signOut } from "@/modules/accounts/sign-in";

const schema = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(1000) });

export const POST = (request: Request) =>
  openWithBody(request, schema, async ({ email, password }) => setSession(await signIn(email, password)));

export const DELETE = (request: Request) =>
  signedIn(request, async () => {
    await signOut((await sessionSecret())!);
    await clearSession();
  });
