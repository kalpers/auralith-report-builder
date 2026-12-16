"use client";

import { useSyncExternalStore } from "react";

/**
 * Chart colors, checked for color blindness and contrast on --color-raised with the order as it is.
 * Don't reorder them or add a ninth: what doesn't fit is drawn as "Other".
 */
export const CHART_THEMES = {
  light: {
    series: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
    surface: "#ffffff", text: "#1d2120", muted: "#585e5b", grid: "#e7e5e0", axis: "#c4c0b8", other: "#a3a099",
  },
  dark: {
    series: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
    surface: "#212625", text: "#e6e9e7", muted: "#a3aaa6", grid: "#333a37", axis: "#4c5551", other: "#7d8581",
  },
} as const;
export type ChartTheme = (typeof CHART_THEMES)[keyof typeof CHART_THEMES];

const listeners = new Set<() => void>();
const current = () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export const useThemeName = () =>
  useSyncExternalStore<"light" | "dark">(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    current,
    () => "light",
  );

export function toggleTheme() {
  const next = current() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("auralith-theme", next);
  listeners.forEach((listener) => listener());
}

const slots = new Map<string, Map<string, number>>();

/**
 * Gives each name a color slot and keeps it, so "West" has one color in every chart and a filter never
 * repaints what is left. Names without a free slot get undefined and are drawn as "Other".
 */
export function colorSlots(field: string, names: string[]): Map<string, number> {
  let known = slots.get(field);
  if (!known) slots.set(field, (known = new Map()));
  const used = new Map<string, number>();
  const taken = new Set<number>();
  for (const name of names) {
    const slot = known.get(name);
    if (slot === undefined || taken.has(slot)) continue;
    used.set(name, slot);
    taken.add(slot);
  }
  for (const name of names) {
    if (used.has(name)) continue;
    const reserved = new Set(known.values());
    const free = [0, 1, 2, 3, 4, 5, 6, 7].filter((slot) => !taken.has(slot));
    const slot = free.find((item) => !reserved.has(item)) ?? free[0];
    if (slot === undefined) break;
    if (!known.has(name)) known.set(name, slot);
    used.set(name, slot);
    taken.add(slot);
  }
  return used;
}
