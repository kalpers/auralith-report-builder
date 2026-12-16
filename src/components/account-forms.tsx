"use client";

import { useState } from "react";

import { post } from "./designer/data";

/** Runs one form's request, and keeps whether it is busy and what went wrong. */
export function useRequest() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (problem) {
      setError((problem as Error).message);
    }
    setBusy(false);
  };
  return { busy, error, run };
}

export const Problem = ({ children }: { children?: string }) =>
  children ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{children}</p> : null;

function Field({ label, ...input }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm">
      {label}
      <input required className="input mt-1" {...input} />
    </label>
  );
}

const read = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? "");

// A full page load starts every visit clean, so nothing fetched for one person stays for the next.
export function SignInForm({ next }: { next: string }) {
  const { busy, error, run } = useRequest();
  return (
    <form
      method="post" className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        void run(async () => {
          await post("/api/session", { email: read(form, "email"), password: read(form, "password") });
          location.assign(next);
        });
      }}
    >
      <Field label="Email address" name="email" type="email" autoComplete="username" autoFocus />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <Problem>{error}</Problem>
      <button className="button-primary w-full" disabled={busy}>Sign in</button>
      <p className="text-xs text-muted">Forgot your password? Ask an administrator for a new link.</p>
    </form>
  );
}

export function WelcomeForm({ link, email }: { link: string; email: string }) {
  const { busy, error, run } = useRequest();
  return (
    <form
      method="post" className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        void run(async () => {
          if (read(form, "password") !== read(form, "again")) throw new Error("The two passwords are different.");
          await post("/api/welcome", { link, password: read(form, "password") });
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, see above
          location.assign("/");
        });
      }}
    >
      <Field label="Email address" name="email" type="email" autoComplete="username" value={email} readOnly />
      <Field label="New password (at least 12 characters)" name="password" type="password" autoComplete="new-password" minLength={12} autoFocus />
      <Field label="The same password again" name="again" type="password" autoComplete="new-password" />
      <Problem>{error}</Problem>
      <button className="button-primary w-full" disabled={busy}>Save and sign in</button>
    </form>
  );
}

export function PasswordForm({ email }: { email: string }) {
  const { busy, error, run } = useRequest();
  const [done, setDone] = useState(false);
  return (
    <form
      method="post" className="max-w-sm space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        setDone(false);
        void run(async () => {
          if (read(form, "password") !== read(form, "again")) throw new Error("The two new passwords are different.");
          await post("/api/account/password", { oldPassword: read(form, "old"), newPassword: read(form, "password") });
          form.reset();
          setDone(true);
        });
      }}
    >
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <Field label="Current password" name="old" type="password" autoComplete="current-password" />
      <Field label="New password (at least 12 characters)" name="password" type="password" autoComplete="new-password" minLength={12} />
      <Field label="The new password again" name="again" type="password" autoComplete="new-password" />
      <Problem>{error}</Problem>
      {done && <p role="status" className="text-sm">Your password was changed. Your other sessions were signed out.</p>}
      <button className="button-primary" disabled={busy}>Change password</button>
    </form>
  );
}

export function SignOutButton() {
  const { busy, run } = useRequest();
  return (
    <button
      type="button" className="rounded-md px-3 py-1.5 text-sm text-muted hover:bg-hover" disabled={busy}
      onClick={() => run(async () => {
        await post("/api/session", undefined, "DELETE");
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, see above
        location.assign("/sign-in");
      })}
    >
      Sign out
    </button>
  );
}
