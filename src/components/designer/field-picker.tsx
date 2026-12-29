"use client";

import { Check, KeyRound, Plus, Rows3, Sigma } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { Model } from "@/modules/model/types";
import type { FieldItem } from "@/modules/reports/build";
import type { Measure } from "@/modules/reports/definition";

import { fieldChoices, likeliest, type FieldChoice } from "./field-choices";
import { TYPE_ICONS } from "./field-list";

const ICONS: Record<FieldChoice["type"], typeof Plus> = { ...TYPE_ICONS, measure: Sigma, rows: Rows3, id: KeyRound };
const WIDTH = 272;
const HEIGHT = 340;

type Props = {
  label: string;
  model: Model;
  /** Only where a value goes. */
  measures?: Measure[];
  disabled?: boolean;
  /** Whether choosing it would change nothing. */
  isUsed?: (item: FieldItem) => boolean;
  onPick: (item: FieldItem) => void;
};

/** A button that opens a list of fields to search: the same as dragging one, for the keyboard and for long lists. */
export function FieldPicker({ label, model, measures, disabled, isUsed, onPick }: Props) {
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const toggle = () => {
    if (at) return setAt(undefined);
    const box = button.current!.getBoundingClientRect();
    const left = Math.max(8, box.right - WIDTH);
    setAt(box.bottom + HEIGHT > window.innerHeight && box.top > HEIGHT ? { left, bottom: window.innerHeight - box.top + 4 } : { left, top: Math.min(box.bottom + 4, Math.max(8, window.innerHeight - HEIGHT - 8)) });
  };
  const close = (refocus: boolean) => {
    setAt(undefined);
    if (refocus) button.current?.focus();
  };
  return (
    <>
      <button ref={button} type="button" className="icon-button h-6 w-6" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={Boolean(at)} disabled={disabled} onClick={toggle}>
        <Plus size={14} aria-hidden />
      </button>
      {at && createPortal(<Choices {...{ label, model, measures, isUsed, at, button }} onClose={close} onPick={(item) => { close(true); onPick(item); }} />, document.body)}
    </>
  );
}

type ChoicesProps = Omit<Props, "disabled"> & { at: React.CSSProperties; button: React.RefObject<HTMLButtonElement | null>; onClose: (refocus: boolean) => void };

function Choices({ label, model, measures, isUsed, at, button, onClose, onPick }: ChoicesProps) {
  const [search, setSearch] = useState("");
  /** Empty until someone moves away from the likeliest. */
  const [moved, setActive] = useState<number>();
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const { groups, more } = fieldChoices(model, measures, search);
  const all = groups.flatMap((group) => group.choices);
  const active = moved ?? likeliest(all, search);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) onClose(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [button, onClose]);
  useEffect(() => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, search]);

  const pick = (choice: FieldChoice | undefined) => {
    if (choice && !isUsed?.(choice.item)) onPick(choice.item);
  };
  const keys = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") setActive(all.length ? (active + (event.key === "ArrowDown" ? 1 : -1) + all.length) % all.length : undefined);
    else if (event.key === "Enter") pick(all[active]);
    else if (event.key === "Escape" || event.key === "Tab") onClose(true);
    else return;
    event.preventDefault();
  };
  return (
    <div ref={box} role="dialog" aria-label={label} style={{ ...at, width: WIDTH }} onKeyDown={keys} className="no-print fixed z-50 rounded-lg border border-line bg-raised p-2 shadow-lg">
      <input
        autoFocus type="text" className="input" placeholder="Find a field" aria-label="Find a field to add" autoComplete="off" value={search}
        role="combobox" aria-expanded aria-controls={id} aria-autocomplete="list" aria-activedescendant={all.length ? `${id}-${active}` : undefined}
        onChange={(event) => { setSearch(event.target.value); setActive(undefined); }}
      />
      <div id={id} role="listbox" aria-label="Fields to add" className="mt-1.5 max-h-68 overflow-y-auto">
        {groups.map((group, g) => {
          const before = groups.slice(0, g).reduce((sum, item) => sum + item.choices.length, 0);
          return (
            <div key={`${g}:${group.name}`} role="group" aria-label={group.name}>
              <p className="heading truncate px-2 pt-2 pb-1" aria-hidden>{group.name}</p>
              {group.choices.map((choice, c) => {
                const index = before + c;
                const used = isUsed?.(choice.item) ?? false;
                const Icon = ICONS[choice.type];
                return (
                  <div
                    key={JSON.stringify(choice.item)} id={`${id}-${index}`} role="option" aria-selected={index === active} aria-disabled={used} title={choice.about}
                    onPointerMove={() => index !== active && setActive(index)} onClick={() => pick(choice)}
                    className={`flex items-center gap-2 rounded-md px-2 py-1 text-sm ${index === active ? "bg-hover" : ""} ${used ? "text-muted" : "cursor-pointer"}`}
                  >
                    <Icon size={14} className="shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                    {used && <Check size={14} className="shrink-0" aria-label="Already here" />}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {!all.length && <p role="status" className="px-2 py-3 text-sm text-muted">No field has this name.</p>}
      {more && <p className="px-2 pt-1.5 text-xs text-muted">There are more. Type a name to find them.</p>}
    </div>
  );
}
