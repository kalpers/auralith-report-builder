import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/config/env";

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * Answers only at the app's own address, which stops DNS tricks, and refuses requests that another
 * website sends, which stops it from acting as the person signed in here.
 */
export function proxy(request: NextRequest) {
  const base = new URL(env().APP_BASE_URL);
  const host = request.headers.get("host") ?? "";
  const origin = request.headers.get("origin");
  // Developing locally, "localhost" and "127.0.0.1" are the same place.
  const known = host === base.host || (LOCAL.test(base.host) && LOCAL.test(host));
  if (!known || (origin && origin !== `${base.protocol}//${host}`)) return new NextResponse("Not allowed.", { status: 403 });
  const response = NextResponse.next();
  if (base.protocol === "https:") response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}
