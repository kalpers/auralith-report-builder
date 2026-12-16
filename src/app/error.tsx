"use client";

import { WelcomeFrame } from "@/components/app-header";

/** Shown in place of a page that failed. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  // Only errors on the server have a code, and only those are in the log.
  const code = (error as { digest?: string } | undefined)?.digest;
  return (
    <WelcomeFrame title="This page couldn't be shown">
      <div role="alert" className="space-y-4 text-sm">
        <p>Something went wrong. Try again in a moment.</p>
        {code && <p>If it keeps happening, give your administrator this code: <code className="font-mono font-semibold">{code}</code></p>}
      </div>
      <button type="button" className="button-primary mt-5 w-full" onClick={() => retry()}>Try again</button>
    </WelcomeFrame>
  );
}
