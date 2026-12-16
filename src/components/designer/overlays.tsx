"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type MenuItem = { label: string; icon: React.ReactNode; onSelect: () => void; danger?: boolean };

/** A button that opens a short list of actions. It is drawn outside the page, so the page's scale doesn't change it. */
export function Menu({ label, icon, items }: { label: string; icon: React.ReactNode; items: MenuItem[] }) {
  const [at, setAt] = useState<{ right: number; top?: number; bottom?: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    list.current?.querySelector("button")?.focus();
    const outside = (event: PointerEvent) => {
      if (!list.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setAt(undefined);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [at]);

  const toggle = () => {
    if (at) return setAt(undefined);
    const box = button.current!.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - box.right);
    setAt(box.bottom + items.length * 36 > window.innerHeight ? { right, bottom: window.innerHeight - box.top + 4 } : { right, top: box.bottom + 4 });
  };
  const keys = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    const buttons = [...list.current!.querySelectorAll("button")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      setAt(undefined);
      button.current?.focus();
    }
  };
  return (
    <>
      <button ref={button} type="button" className="icon-button h-7 w-7" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={Boolean(at)} onClick={toggle}>
        {icon}
      </button>
      {at &&
        createPortal(
          <div ref={list} role="menu" aria-label={label} style={at} onKeyDown={keys} className="no-print fixed z-50 min-w-48 rounded-lg border border-line bg-raised p-1 shadow-lg">
            {items.map((item) => (
              <button
                key={item.label} type="button" role="menuitem"
                className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-hover ${item.danger ? "text-danger" : ""}`}
                onClick={() => {
                  setAt(undefined);
                  item.onSelect();
                }}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** A window over the page. The browser handles focus and Escape. */
export function Dialog({ title, onClose, side = false, children }: { title: string; onClose: () => void; side?: boolean; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
    element.querySelector<HTMLElement>("[data-first]")?.focus();
  }, []);
  return (
    <dialog
      ref={dialog} onClose={onClose} onKeyDown={(event) => event.stopPropagation()} aria-label={title}
      onPointerDown={(event) => event.target === dialog.current && dialog.current.close()}
      className={`bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/30 ${side ? "my-0 mr-0 ml-auto h-dvh max-h-none w-105 max-w-full border-l border-line" : "m-auto w-160 max-w-[calc(100vw-2rem)] rounded-xl border border-line"}`}
    >
      <div className="flex h-full flex-col p-5">
        <div className="mb-4 flex shrink-0 items-center justify-between gap-4">
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current!.close()}>
            <X size={18} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
