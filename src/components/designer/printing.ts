/** Set from just before the browser prints until just after. */
let printing = false;

export const isPrinting = () => printing;

const SMALLEST_TEXT = 0.6;
/** Rows come out a little taller on paper than measured here, as lines and text don't shrink evenly. */
const SPARE = 0.9;

/** Paper can't scroll, so a table that doesn't fit its visual is shrunk, and says so if that isn't enough. */
function fitTables() {
  for (const box of document.querySelectorAll<HTMLElement>("[data-fit]")) {
    const table = box.querySelector("table")!;
    const room = box.clientHeight - (box.scrollHeight - table.offsetHeight);
    const fits = Math.min(room / table.offsetHeight, box.clientWidth / table.offsetWidth);
    if (fits >= 1) continue;
    box.toggleAttribute("data-cut", fits * SPARE < SMALLEST_TEXT);
    box.scrollTo(0, 0);
    table.style.zoom = String(Math.max(fits * SPARE, SMALLEST_TEXT));
  }
}

function unfitTables() {
  for (const box of document.querySelectorAll<HTMLElement>("[data-fit]")) {
    box.removeAttribute("data-cut");
    box.querySelector("table")!.style.zoom = "";
  }
}

/**
 * Calls `change` as printing starts and ends. What it renders at the start has to be on the page before
 * the browser draws it, so the caller's update is applied at once.
 */
export function onPrinting(change: () => void, flush: (update: () => void) => void) {
  const start = () => {
    printing = true;
    flush(change);
    fitTables();
  };
  const end = () => {
    printing = false;
    unfitTables();
    change();
  };
  addEventListener("beforeprint", start);
  addEventListener("afterprint", end);
  return () => {
    removeEventListener("beforeprint", start);
    removeEventListener("afterprint", end);
  };
}
