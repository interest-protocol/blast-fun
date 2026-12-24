import { prefersReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";

const CONTROL = "input, select, textarea, button";

/**
 * Where a main button's press goes when a field blocks it: the field comes to the middle of the screen, clear of the
 * header and the bar at the bottom, then its control takes the keyboard. A line of text is shown but takes no focus:
 * that would leave the trader with nothing to type into. A field that opens a list opens it: the next tap is the choice.
 */
export function landOnField(field: HTMLElement | null | undefined): void {
  if (!field) return;
  field.scrollIntoView?.({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
  const control = field.matches(CONTROL) ? field : field.querySelector<HTMLElement>(":is(input, select, textarea):not([disabled])");
  // `preventScroll`, or Safari scrolls the field to its own idea of the right place.
  control?.focus({ preventScroll: true });
  if (control?.getAttribute("aria-haspopup") === "dialog") control.click();
}
