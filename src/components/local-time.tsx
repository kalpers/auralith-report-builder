"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** A moment in the language and time zone of the person reading. Only the browser knows those, so the page arrives with UTC. */
export function LocalTime({ at, className }: { at: string; className?: string }) {
  const text = useSyncExternalStore(
    never,
    () => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }),
    () => `${at.slice(0, 19).replace("T", " ")} UTC`,
  );
  return <time dateTime={at} className={className}>{text}</time>;
}
