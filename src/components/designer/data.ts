"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import type { Source } from "@/modules/reports/definition";

type Entry = { data?: unknown; error?: string; pending?: boolean };

/** Answers already fetched, so visuals that ask the same thing share one request. A question includes its source. */
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
const MOST_ENTRIES = 300;
/** How many visuals use each answer now. */
const inUse = new Map<string, number>();
/** On this page's own clock. Answers the server read before it are too old. */
let refreshedAt: number | undefined;

const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export async function post<Result>(path: string, body?: unknown, method = "POST"): Promise<Result> {
  let response: Response;
  try {
    response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  } catch {
    throw new Error("Can't reach the server.");
  }
  const json = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw Object.assign(new Error(json.error ?? "Something went wrong."), { status: response.status });
  return json as Result;
}

async function load(key: string) {
  const pending: Entry = { pending: true };
  cache.set(key, pending);
  const split = key.indexOf(" ");
  let entry: Entry;
  try {
    const body = JSON.parse(key.slice(split + 1)) as object;
    const maxAge = refreshedAt === undefined ? undefined : Math.floor(performance.now() - refreshedAt);
    entry = { data: await post(key.slice(0, split), { ...body, maxAge }) };
  } catch (error) {
    entry = { error: (error as Error).message };
  }
  // A refresh may have emptied the cache since.
  if (cache.get(key) !== pending) return;
  cache.set(key, entry);
  for (const old of cache.keys()) {
    if (cache.size <= MOST_ENTRIES) break;
    if (!cache.get(old)!.pending && old !== key) cache.delete(old);
  }
  notify();
}

export const isLoadingData = () => [...cache.values()].some((entry) => entry.pending);

/** Forgets the answers here, so the server decides again whether the ones it kept will do. */
export function forgetData() {
  cache.clear();
  notify();
}

/** Reads everything from the database again, also what is only shown later. */
export function refreshData() {
  refreshedAt = performance.now();
  forgetData();
}

/** The oldest and newest moment at which the answers in use were read, or nothing. As text, so it only changes when they do. */
function readTimes(): string {
  const times = [...inUse.keys()].flatMap((key) => (cache.get(key)?.data as { readAt?: string } | undefined)?.readAt ?? []).sort();
  return times.length ? `${times[0]} ${times.at(-1)}` : "";
}

export function useReadTimes(): { oldest: string; newest: string } | undefined {
  const [oldest, newest] = useSyncExternalStore(subscribe, readTimes, () => "").split(" ");
  return oldest && newest ? { oldest, newest } : undefined;
}

export type Loaded<Result, Extra> = {
  /** The latest answer, with the `extra` it was asked with. It stays while the next one loads. */
  shown?: { data: Result; extra: Extra };
  error?: string;
  loading: boolean;
};

export function useData<Result, Extra = undefined>(path: string, body: ({ source: Source } & Record<string, unknown>) | undefined, extra: Extra): Loaded<Result, Extra> {
  const key = body === undefined ? "" : `${path} ${JSON.stringify(body)}`;
  const entry = useSyncExternalStore(subscribe, () => cache.get(key), () => undefined);
  useEffect(() => {
    if (key && !entry) void load(key);
  }, [key, entry]);
  useEffect(() => {
    if (!key) return;
    inUse.set(key, (inUse.get(key) ?? 0) + 1);
    notify();
    return () => {
      const left = inUse.get(key)! - 1;
      if (left) inUse.set(key, left);
      else inUse.delete(key);
      notify();
    };
  }, [key]);

  const [last, setLast] = useState<{ key: string; data: Result; extra: Extra }>();
  const data = entry?.data as Result | undefined;
  if (data !== undefined && (last?.data !== data || last.key !== key)) setLast({ key, data, extra });

  if (!key) return { loading: false };
  if (data !== undefined) return { shown: { data, extra }, loading: false };
  if (entry?.error) return { error: entry.error, loading: false };
  return { shown: last && { data: last.data, extra: last.extra }, loading: true };
}
