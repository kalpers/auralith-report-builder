"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import type { Source } from "@/modules/reports/definition";

type Entry = { data?: unknown; error?: string };

/** Answers already fetched, so visuals that ask the same thing share one request. They outlive the page, so a question includes its source. */
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
const MOST_ENTRIES = 300;
const PENDING: Entry = {};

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
  cache.set(key, PENDING);
  const split = key.indexOf(" ");
  let entry: Entry;
  try {
    entry = { data: await post(key.slice(0, split), JSON.parse(key.slice(split + 1))) };
  } catch (error) {
    entry = { error: (error as Error).message };
  }
  // A refresh may have emptied the cache since.
  if (cache.get(key) !== PENDING) return;
  cache.set(key, entry);
  for (const old of cache.keys()) {
    if (cache.size <= MOST_ENTRIES) break;
    if (cache.get(old) !== PENDING && old !== key) cache.delete(old);
  }
  notify();
}

export const isLoadingData = () => [...cache.values()].includes(PENDING);

export function refreshData() {
  cache.clear();
  notify();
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

  const [last, setLast] = useState<{ key: string; data: Result; extra: Extra }>();
  const data = entry?.data as Result | undefined;
  if (data !== undefined && (last?.data !== data || last.key !== key)) setLast({ key, data, extra });

  if (!key) return { loading: false };
  if (data !== undefined) return { shown: { data, extra }, loading: false };
  if (entry?.error) return { error: entry.error, loading: false };
  return { shown: last && { data: last.data, extra: last.extra }, loading: true };
}
