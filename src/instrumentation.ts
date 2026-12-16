import type { Instrumentation } from "next";

/** Next.js calls this for errors while making a page. API routes log their own, in src/http/json.ts. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  // Next.js fills this in while building, and leaves the rest out for its other runtime, which has no files.
  // eslint-disable-next-line no-restricted-properties -- a build constant, not a setting
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logError } = await import("@/http/error-log");
  // The same code that src/app/error.tsx shows.
  const digest = (error as { digest?: unknown } | undefined)?.digest;
  // Not request.path: the address of an invitation holds its secret.
  logError(error, `${request.method} ${context.routePath}`, typeof digest === "string" ? digest : undefined);
};
