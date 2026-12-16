"use client";

import { Check, Link2, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Problem, useRequest } from "@/components/account-forms";
import { canBuild, type Everyone, type Role } from "@/modules/accounts/roles";

import { post } from "./data";
import { Dialog } from "./overlays";

type Someone = { id: string; name: string; email: string; role: Role };
type Sharing = { everyone: Everyone; shares: { userId: string; canEdit: boolean }[] };

export function ShareDialog({ reportId, onClose }: { reportId: string; onClose: () => void }) {
  const [people, setPeople] = useState<Someone[]>([]);
  const [sharing, setSharing] = useState<Sharing>();
  const [unread, setUnread] = useState<string>();
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useRequest();
  const path = `/api/reports/${reportId}/shares`;

  useEffect(() => {
    let open = true;
    post<Sharing & { people: Someone[] }>(path, undefined, "GET").then(
      ({ people: found, ...rest }) => {
        if (!open) return;
        setPeople(found);
        setSharing(rest);
      },
      // Nothing can be changed until the current sharing is known, or saving would wipe it.
      (problem: Error) => open && setUnread(problem.message),
    );
    return () => {
      open = false;
    };
  }, [path]);

  const save = (next: Sharing) => run(async () => {
    await post(path, next, "PUT");
    setSharing(next);
  });
  const others = people.filter((person) => !sharing?.shares.some((share) => share.userId === person.id));

  return (
    <Dialog title="Share this report" onClose={onClose}>
      {!sharing ? (unread ? <Problem>{unread}</Problem> : <p className="text-sm text-muted">Loading</p>) : (
        <div className="space-y-4">
          <label className="flex items-center justify-between gap-4 text-sm">
            Everyone with an account
            <span className="w-40">
              <select className="input" disabled={busy} value={sharing.everyone} onChange={(event) => void save({ ...sharing, everyone: event.target.value as Everyone })}>
                <option value="none">No access</option>
                <option value="view">Can view</option>
                <option value="edit">Can edit</option>
              </select>
            </span>
          </label>
          <div className="border-t border-line pt-4">
            <select
              className="input" aria-label="Add a person" disabled={busy || !others.length} value=""
              onChange={(event) => void save({ ...sharing, shares: [...sharing.shares, { userId: event.target.value, canEdit: false }] })}
            >
              <option value="">{others.length ? "Add a person" : "There is nobody else to add"}</option>
              {others.map((person) => <option key={person.id} value={person.id}>{person.name} ({person.email})</option>)}
            </select>
            <ul className="mt-2 max-h-64 overflow-y-auto">
              {sharing.shares.map((share) => {
                const person = people.find((item) => item.id === share.userId);
                if (!person) return null;
                const set = (canEdit: boolean) => save({ ...sharing, shares: sharing.shares.map((item) => (item === share ? { ...item, canEdit } : item)) });
                return (
                  <li key={share.userId} className="flex items-center gap-2 py-1.5">
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="truncate font-medium">{person.name}</p>
                      <p className="truncate text-xs text-muted">{person.email}</p>
                    </div>
                    {!canBuild(person) ? <span className="px-2 text-sm text-muted">Can view</span> : (
                      <span className="w-28">
                        <select className="input" aria-label={`Access for ${person.name}`} disabled={busy} value={share.canEdit ? "edit" : "view"} onChange={(event) => void set(event.target.value === "edit")}>
                          <option value="view">Can view</option>
                          <option value="edit">Can edit</option>
                        </select>
                      </span>
                    )}
                    <button
                      type="button" className="icon-button" aria-label={`Stop sharing with ${person.name}`} disabled={busy}
                      onClick={() => void save({ ...sharing, shares: sharing.shares.filter((item) => item !== share) })}
                    >
                      <X size={15} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <Problem>{error}</Problem>
          <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
            <p className="text-xs text-muted">Viewer accounts can never edit. They see only the data in this report.</p>
            <button type="button" className="button shrink-0" onClick={() => void navigator.clipboard.writeText(location.href).then(() => setCopied(true))}>
              {copied ? <Check size={15} aria-hidden /> : <Link2 size={15} aria-hidden />} {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
