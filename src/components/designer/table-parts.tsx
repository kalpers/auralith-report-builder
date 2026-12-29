import { TriangleAlert } from "lucide-react";

import type { Cell } from "@/modules/query/run";
import type { Dimension, Filter } from "@/modules/reports/definition";

/** Shown only on paper, when rows are left out. */
export const CutNote = () => <p className="cut-note text-xs text-muted">Not everything fits here. Download the CSV for all of it.</p>;

export const filtersFor = (dimensions: Dimension[], row: Cell[]): Filter[] =>
  dimensions.map((field, i) => ({ field, test: { op: "in", values: [row[i] as string | null] } }));

/** What someone has to know about the numbers above it. */
export function Notes({ notes, skipped }: { notes: (string | false | undefined)[]; skipped: string[] }) {
  const text = [
    ...notes,
    skipped.length > 0 && `Not everything here is filtered by ${skipped.join(" or ")}: no link between the tables.`,
  ].filter(Boolean).join(" ");
  if (!text) return null;
  return (
    <p className="flex shrink-0 items-center gap-1 pt-1 text-xs text-muted" title={text}>
      <TriangleAlert size={12} className="shrink-0 text-warning" aria-hidden />
      <span className="truncate">{text}</span>
    </p>
  );
}
