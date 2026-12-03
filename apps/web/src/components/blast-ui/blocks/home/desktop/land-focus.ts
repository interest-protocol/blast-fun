import { useEffect, type RefObject } from "react";

/**
 * On open, focus lands where the board puts it (the current choice, a row's handle), not on the
 * popover's first field. The kit popover has no initial-focus option, so this moves focus once
 * Base UI has placed it. `inside` is any element in the popover; `selector` runs in the popover.
 */
export function useLandFocus(open: boolean, inside: RefObject<HTMLElement | null>, selector: string) {
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      inside.current?.closest(".k-pop")?.querySelector<HTMLElement>(selector)?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [open, inside, selector]);
}
