"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import type { ReportDefinition } from "@/modules/reports/definition";

import { post } from "./data";

export type Doc = { name: string; definition: ReportDefinition };
export type SaveStatus = "saved" | "saving" | "error" | "conflict" | "refused";

type State = { past: Doc[]; present: Doc; future: Doc[]; key?: string; at: number };
type Action = { type: "change"; change: (doc: Doc) => Doc; key?: string; at: number } | { type: "undo" } | { type: "redo" };

const MOST_STEPS = 100;

function reduce(state: State, action: Action): State {
  if (action.type === "undo") {
    const previous = state.past.at(-1);
    return previous ? { past: state.past.slice(0, -1), present: previous, future: [state.present, ...state.future], at: 0 } : state;
  }
  if (action.type === "redo") {
    const [next, ...future] = state.future;
    return next ? { past: [...state.past, state.present], present: next, future, at: 0 } : state;
  }
  const present = action.change(state.present);
  if (present === state.present) return state;
  // Typing in one box counts as one step, not one for each letter.
  const same = action.key !== undefined && action.key === state.key && action.at - state.at < 1500;
  return {
    past: same ? state.past : [...state.past.slice(1 - MOST_STEPS), state.present],
    present,
    future: [],
    key: action.key,
    at: action.at,
  };
}

/** The report being edited, with undo and automatic saving. */
export function useReport(id: string, initial: Doc, revision: number) {
  const [state, dispatch] = useReducer(reduce, { past: [], present: initial, future: [], at: 0 });
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [savedDoc, setSavedDoc] = useState(initial);
  /** Why a save was turned down, when the person can do something about it. */
  const [reason, setReason] = useState<string>();
  const { present } = state;

  const sync = useRef({ latest: initial, saved: initial, revision, busy: false, stopped: false });

  const save = useCallback(async () => {
    const now = sync.current;
    if (now.busy || now.stopped) return;
    now.busy = true;
    while (now.latest !== now.saved) {
      const doc = now.latest;
      setStatus("saving");
      try {
        const result = await post<{ revision: number }>(`/api/reports/${id}`, { revision: now.revision, ...doc }, "PUT");
        now.revision = result.revision;
        now.saved = doc;
        setSavedDoc(doc);
        setStatus("saved");
        setReason(undefined);
      } catch (error) {
        const code = (error as { status?: number }).status ?? 0;
        // Signing in again can fix a 401, so it keeps trying.
        now.stopped = [403, 404, 409].includes(code);
        setStatus(code === 409 ? "conflict" : now.stopped ? "refused" : "error");
        setReason([401, 403, 404].includes(code) ? `Your latest changes aren't saved. ${(error as Error).message}` : undefined);
        break;
      }
    }
    now.busy = false;
  }, [id]);

  useEffect(() => {
    sync.current.latest = present;
    if (present === sync.current.saved) return;
    const timer = setTimeout(save, 600);
    return () => clearTimeout(timer);
  }, [present, save]);

  useEffect(() => {
    if (status !== "error") return;
    const timer = setInterval(save, 5000);
    return () => clearInterval(timer);
  }, [status, save]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (sync.current.latest !== sync.current.saved) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      void save();
    };
  }, [save]);

  return {
    doc: present,
    // A change waits a moment before it is sent, and isn't saved until then.
    status: status === "saved" && present !== savedDoc ? ("saving" as const) : status,
    reason,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    undo: useCallback(() => dispatch({ type: "undo" }), []),
    redo: useCallback(() => dispatch({ type: "redo" }), []),
    change: useCallback((change: (doc: Doc) => Doc, key?: string) => dispatch({ type: "change", change, key, at: Date.now() }), []),
  };
}
