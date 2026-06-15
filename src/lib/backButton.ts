// Android hardware/gesture back-button coordination.
//
// On Android, pressing Back (button or edge gesture) should dismiss whatever
// overlay is on top — a sheet, the Wrapped story, the action menu — instead of
// closing the whole app. Overlays register a close handler while they're open;
// the global listener (wired in App.tsx) pops the most-recent one. No-ops on web.

import { useEffect, useRef } from "react";

type CloseFn = () => void;

interface Entry {
  id: number;
  close: CloseFn;
}

const stack: Entry[] = [];
let seq = 1;

/** Close the top-most registered overlay. Returns true if one was closed. */
export function runBackHandler(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

/** True if any overlay is currently registered (something is open). */
export function hasBackHandler(): boolean {
  return stack.length > 0;
}

/**
 * Register `close` as the back action while `active` is true. LIFO — the most
 * recently opened overlay is dismissed first. The `close` reference is kept
 * fresh via a ref so callers don't need to memoize it.
 */
export function useBackHandler(active: boolean, close: CloseFn): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!active) return;
    const entry: Entry = { id: seq++, close: () => closeRef.current() };
    stack.push(entry);
    return () => {
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [active]);
}
