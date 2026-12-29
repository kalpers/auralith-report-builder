"use client";

import { CornerDownLeft, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ask } from "@/modules/ask/ask";
import type { Model } from "@/modules/model/types";
import { newVisual, visualTitle } from "@/modules/reports/build";
import type { Condition, Measure, Source, Visual } from "@/modules/reports/definition";

import { VisualBody } from "./visual-body";

type Props = { model: Model; measures: Measure[]; filters: Condition[]; source: Source; onAdd: (visual: Visual) => void };

/** Type "revenue by region" to see the chart, and press Enter to keep it. */
export function AskBar({ model, measures, filters, source, onAdd }: Props) {
  const [text, setText] = useState("");
  const [settled, setSettled] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // Wait for a pause in typing, so half a word doesn't run a query.
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const build = (request: string): { visual?: Visual; unknown: string[] } => {
    const answer = ask(request, model, measures);
    if (!answer.visual) return { unknown: answer.unknown };
    const { type, ...fields } = answer.visual;
    return { unknown: answer.unknown, visual: { ...newVisual(type, { x: 0, y: 0 }), ...fields } };
  };
  const { visual, unknown } = build(settled);
  const add = () => {
    const now = build(text).visual;
    if (!now) return;
    onAdd(now);
    setText("");
    setSettled("");
    input.current?.blur();
  };
  const example = measures[0] ? `${measures[0].name.toLowerCase()} by month` : "top 5 customers by total";

  return (
    <div
      className="no-print relative w-full max-w-xl"
      onFocus={() => setOpen(true)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}
    >
      <Sparkles size={15} className="pointer-events-none absolute top-2 left-2.5 text-muted" aria-hidden />
      <input
        ref={input} value={text} onChange={(event) => setText(event.target.value)} aria-label="Describe a visual" placeholder={`Describe a visual: ${example}`}
        className="input pr-9 pl-8"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") add();
          if (event.key === "Escape") input.current?.blur();
        }}
      />
      {open && settled.trim() && (
        <div tabIndex={-1} className="absolute inset-x-0 top-10 z-40 rounded-lg border border-line bg-raised p-3 shadow-xl">
          {visual ? (
            <>
              <p className="mb-2 truncate text-sm font-medium">{visualTitle(model, measures, visual)}</p>
              <div className="h-60">
                <VisualBody source={source} visual={visual} model={model} measures={measures} filters={filters} drill={[]} />
              </div>
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="min-w-0 truncate text-xs text-muted">{unknown.length > 0 && `Not understood: ${unknown.join(", ")}`}</p>
                <button type="button" className="button-primary" onClick={add}>
                  Add to the page <CornerDownLeft size={14} aria-hidden />
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">Use the names of your fields and measures, such as &quot;{example}&quot;.</p>
          )}
        </div>
      )}
    </div>
  );
}
