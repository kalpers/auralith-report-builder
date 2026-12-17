/** What an entry in the activity log is about. Saved with each entry, so don't rename one. */
export const AUDIT_KINDS = ["sign-in", "people", "databases", "row-rules", "reports", "backups"] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];

export const KIND_NAMES: Record<AuditKind, string> = {
  "sign-in": "Signing in",
  people: "People",
  databases: "Databases",
  "row-rules": "Row rules",
  reports: "Reports",
  backups: "Backups",
};
