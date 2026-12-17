"use client";

import { WelcomeFrame } from "@/components/app-header";

/** Shown in place of a page that failed. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  // Only errors on the server have a code, and only those are in the log.
  const code = (error as { digest?: string } | undefined)?.digest;
  if (code === "storage-outdated") {
    return (
      <WelcomeFrame title="One step left after the update">
        <div role="alert" className="space-y-4 text-sm">
          <p>Report storage isn&apos;t ready for this version of the app. On the computer that runs the app, run:</p>
          <p><code className="font-mono font-semibold">npm run db:setup</code></p>
          <p>Accounts and reports stay as they are.</p>
        </div>
        <button type="button" className="button-primary mt-5 w-full" onClick={() => retry()}>Try again</button>
      </WelcomeFrame>
    );
  }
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
