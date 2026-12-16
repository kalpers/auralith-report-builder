import { signedIn } from "@/http/json";
import { requireBuilder } from "@/http/session";
import { getModel } from "@/modules/query/run";

/** Reads the fields again from the database. */
export const POST = (request: Request) => signedIn(request, () => getModel(true), requireBuilder);
