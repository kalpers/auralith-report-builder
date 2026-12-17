const MOST_LISTED = 10;
const LONGEST = 80;

const clip = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text);

/** The first ten, and how many more there are, so one entry never fills the page. */
export const listed = (items: string[]) =>
  items.slice(0, MOST_LISTED).map(clip).join(", ") + (items.length > MOST_LISTED ? ` and ${items.length - MOST_LISTED} more` : "");

/** Names aren't unique, email addresses are. */
export const who = (person: { name: string; email: string }) => `${person.name} (${person.email})`;

/** What is in one list and not in the other. */
export function difference<T>(before: T[], after: T[]): { added: T[]; removed: T[] } {
  const [old, now] = [new Set(before), new Set(after)];
  return { added: after.filter((item) => !old.has(item)), removed: before.filter((item) => !now.has(item)) };
}
