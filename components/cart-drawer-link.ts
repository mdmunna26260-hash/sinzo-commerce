import type { MouseEvent } from "react";

/* Keep the real /cart link when JS is unavailable or a new tab is requested. */
export function openCartOnClick(e: MouseEvent<HTMLAnchorElement>, open: (() => void) | null) {
  if (!open || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  open();
}
