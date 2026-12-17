export const ROLES = ["admin", "builder", "viewer"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_NAMES: Record<Role, string> = { admin: "Administrator", builder: "Builder", viewer: "Viewer" };

/** What everyone with an account may do with a report. */
export const EVERYONE = ["none", "view", "edit"] as const;
export type Everyone = (typeof EVERYONE)[number];

/** Builders can query everything in every data source. Viewers only see reports shared with them. */
export const canBuild = (person: { role: Role }) => person.role !== "viewer";
export const isAdmin = (person: { role: Role }) => person.role === "admin";

export type Access = "owner" | "edit" | "view";

type Sharing = { ownerId: string | null; everyone: Everyone; canEdit: boolean | null };

/**
 * What a person may do with a report, or undefined when they may not know it exists. `canEdit` is their
 * own share, or null without one. Administrators get no special access, and viewers never more than "view".
 */
export function accessTo(person: { id: string; role: Role }, report: Sharing): Access | undefined {
  const owner = report.ownerId === person.id;
  if (!owner && report.canEdit === null && report.everyone === "none") return undefined;
  if (!canBuild(person)) return "view";
  if (owner) return "owner";
  return report.canEdit || report.everyone === "edit" ? "edit" : "view";
}
