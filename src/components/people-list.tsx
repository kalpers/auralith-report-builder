"use client";

import { Check, Copy, Link2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { ListedPerson } from "@/modules/accounts/people";
import { canBuild, type Role } from "@/modules/accounts/roles";

import { Problem, useRequest } from "./account-forms";
import { post } from "./designer/data";

const ROLE_NAMES: Record<Role, string> = { admin: "Administrator", builder: "Builder", viewer: "Viewer" };

const RoleOptions = () =>
  (Object.keys(ROLE_NAMES) as Role[]).map((role) => <option key={role} value={role}>{ROLE_NAMES[role]}</option>);

export function PeopleList({ people, selfId }: { people: ListedPerson[]; selfId: string }) {
  const router = useRouter();
  const { busy, error, run } = useRequest();
  const [link, setLink] = useState<{ url: string; name: string }>();
  const [copied, setCopied] = useState(false);

  const change = (action: () => Promise<unknown>) => run(async () => {
    await action();
    router.refresh();
  });
  const showLink = (url: string, name: string) => {
    setLink({ url, name });
    setCopied(false);
  };
  const newLink = (person: ListedPerson) => change(async () => showLink((await post<{ link: string }>(`/api/people/${person.id}/link`)).link, person.name));
  const takeOver = (person: ListedPerson) => {
    const sure = confirm(`Become the owner of ${person.name}'s reports (${person.reports})? You will be able to open and share them.`);
    if (sure) void change(() => post(`/api/people/${person.id}/take-over`));
  };

  return (
    <div className="space-y-6">
      <form
        className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-sidebar p-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = Object.fromEntries(new FormData(form)) as { name: string };
          void change(async () => {
            showLink((await post<{ link: string }>("/api/people", values)).link, values.name);
            form.reset();
          });
        }}
      >
        <label className="min-w-40 flex-1 text-sm">Name<input name="name" required maxLength={100} className="input mt-1" /></label>
        <label className="min-w-52 flex-1 text-sm">Email address<input name="email" type="email" required className="input mt-1" /></label>
        <label className="w-36 text-sm">Role<select name="role" defaultValue="viewer" className="input mt-1"><RoleOptions /></select></label>
        <button className="button-primary" disabled={busy}><UserPlus size={15} aria-hidden /> Invite</button>
      </form>
      <Problem>{error}</Problem>
      {link && (
        <div role="status" className="rounded-lg bg-accent-soft p-4 text-sm">
          <p className="mb-2">Send this link to {link.name}. It works once, for 7 days, and lets them choose a password.</p>
          <div className="flex gap-2">
            <input readOnly className="input font-mono" aria-label="Link" value={link.url} onFocus={(event) => event.target.select()} />
            <button type="button" className="button" onClick={() => void navigator.clipboard.writeText(link.url).then(() => setCopied(true))}>
              {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
      <ul className="divide-y divide-line rounded-lg border border-line">
        {people.map((person) => (
          <li key={person.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <div className={`min-w-48 flex-1 ${person.disabled ? "text-muted" : ""}`}>
              <p className="font-medium">{person.name}{person.id === selfId && <span className="font-normal text-muted"> (you)</span>}</p>
              <p className="text-sm text-muted">{person.email}{person.disabled ? ", turned off" : person.joined ? "" : ", invited"}</p>
            </div>
            {person.reports > 0 && (person.disabled || !canBuild(person)) && (
              <button type="button" className="button" disabled={busy} onClick={() => takeOver(person)}>
                Take over {person.reports} {person.reports === 1 ? "report" : "reports"}
              </button>
            )}
            {!person.disabled && (
              <button type="button" className="button" disabled={busy} onClick={() => void newLink(person)}>
                <Link2 size={15} aria-hidden /> {person.joined ? "Reset password" : "New invitation"}
              </button>
            )}
            <div className="w-36">
              <select className="input" aria-label={`Role of ${person.name}`} value={person.role} disabled={busy || person.disabled} onChange={(event) => void change(() => post(`/api/people/${person.id}`, { role: event.target.value }, "PATCH"))}>
                <RoleOptions />
              </select>
            </div>
            {person.id !== selfId && (
              <button type="button" className="button w-24 justify-center" disabled={busy} onClick={() => void change(() => post(`/api/people/${person.id}`, { disabled: !person.disabled }, "PATCH"))}>
                {person.disabled ? "Turn on" : "Turn off"}
              </button>
            )}
          </li>
        ))}
      </ul>
      <dl className="space-y-1 text-sm text-muted">
        <div><dt className="inline font-medium">Viewer:</dt> <dd className="inline">opens reports shared with them, and sees only the data in those reports. Row rules on the Databases page can limit it further.</dd></div>
        <div><dt className="inline font-medium">Builder:</dt> <dd className="inline">makes and shares reports. Can read everything in every database that was added here, unless a row rule limits them.</dd></div>
        <div><dt className="inline font-medium">Administrator:</dt> <dd className="inline">a builder who also manages people. Doesn&apos;t see other people&apos;s private reports.</dd></div>
      </dl>
    </div>
  );
}
