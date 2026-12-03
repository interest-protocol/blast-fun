import { useEffect, type RefObject } from "react";

/**
 * On open, focus lands where the board puts it (the current choice, a row's handle, a menu's
 * first row), not on the popup itself. The kit popover and menu have no initial-focus option, so
 * this moves focus once Base UI has placed it. `inside` is any element in the popup, or the
 * popup's id; `selector` runs in the popup.
 */
export function useLandFocus(open: boolean, inside: RefObject<HTMLElement | null> | string, selector: string) {
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      const popup = typeof inside === "string" ? document.getElementById(inside) : inside.current?.closest(".k-pop");
      popup?.querySelector<HTMLElement>(selector)?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [open, inside, selector]);
}
