"use client";

import { useEffect } from "react";

import { PAGE_HEIGHT, PAGE_WIDTH } from "@/modules/reports/definition";

import { isLoadingData } from "./data";

const CHECK_EVERY = 200;
/** How long nothing may be loading, which also lets the charts finish drawing. */
const QUIET = 600;
const LONGEST = 60_000;

type Props = { onDone: () => void; onTooSlow: () => void; onCancel: () => void; children: React.ReactNode };

/**
 * Draws every page where it can't be seen, waits for their data, and opens the print window. Printing
 * can't wait for anything itself, so it all has to be there first.
 */
export function PrintPages({ onDone, onTooSlow, onCancel, children }: Props) {
  useEffect(() => {
    let quiet = 0;
    let waited = 0;
    const timer = setInterval(() => {
      waited += CHECK_EVERY;
      quiet = isLoadingData() ? 0 : quiet + CHECK_EVERY;
      if (quiet < QUIET && waited < LONGEST) return;
      clearInterval(timer);
      if (quiet < QUIET) return onTooSlow();
      window.print();
    }, CHECK_EVERY);
    addEventListener("afterprint", onDone);
    return () => {
      clearInterval(timer);
      removeEventListener("afterprint", onDone);
    };
  }, [onDone, onTooSlow]);

  return (
    <>
      <div role="status" className="no-print absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-canvas">
        <p>Getting every page ready to print</p>
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
      </div>
      <div className="fixed top-0 -left-[20000px] print:static">{children}</div>
    </>
  );
}

export const PrintSheet = ({ children }: { children: React.ReactNode }) => (
  <div style={{ width: PAGE_WIDTH, height: PAGE_HEIGHT }} className="print-sheet relative overflow-hidden bg-canvas break-after-page last:break-after-auto">
    {children}
  </div>
);
