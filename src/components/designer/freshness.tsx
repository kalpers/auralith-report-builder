"use client";

import { RefreshCw } from "lucide-react";

import { refreshData, useReadTimes } from "./data";

/** The time alone for today, and with its date otherwise: a report can stay open overnight. */
function moment(at: string) {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(undefined, { ...(!today && { dateStyle: "medium" }), timeStyle: "short" });
}

/** Says when the numbers on the page were read, because answers are kept for a while, and reads them again. */
export function Freshness() {
  const times = useReadTimes();
  if (!times) return null;
  const [oldest, newest] = [moment(times.oldest), moment(times.newest)];
  return (
    <div className="flex shrink-0 items-center gap-1 pr-3 pl-2 text-xs text-muted">
      <span>Numbers from {oldest === newest ? oldest : `${oldest} to ${newest}`}</span>
      <button type="button" className="icon-button h-7 w-7" aria-label="Refresh the numbers" title="Refresh the numbers" onClick={refreshData}><RefreshCw size={14} aria-hidden /></button>
    </div>
  );
}
