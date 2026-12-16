/** Set from just before the browser prints until just after. */
let printing = false;

export const isPrinting = () => printing;

/**
 * Calls `change` as printing starts and ends. What it renders at the start has to be on the page before
 * the browser draws it, so the caller's update is applied at once.
 */
export function onPrinting(change: () => void, flush: (update: () => void) => void) {
  const start = () => {
    printing = true;
    flush(change);
  };
  const end = () => {
    printing = false;
    change();
  };
  addEventListener("beforeprint", start);
  addEventListener("afterprint", end);
  return () => {
    removeEventListener("beforeprint", start);
    removeEventListener("afterprint", end);
  };
}
