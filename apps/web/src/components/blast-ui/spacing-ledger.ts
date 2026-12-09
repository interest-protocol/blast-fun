/**
 * Exceptions to the 8-point spacing guard (`spacing-scale.test.ts`). Each entry is one
 * declaration that is derived from other geometry rather than chosen, with the reason.
 * An entry that matches nothing fails the test, and so does a ledger longer than
 * `LEDGER_CAP`: fix the value before reaching for an entry.
 */
export type LedgerEntry = {
  file: string;
  /** "phone" (kit.css max-width 760px), "desktop" (kit.css's other widths) or "" (no media query). */
  media: "phone" | "desktop" | "";
  selector: string;
  property: string;
  value: string;
  reason: string;
};

export const LEDGER_CAP = 1;

export const SPACING_LEDGER: readonly LedgerEntry[] = [
  {
    file: "src/components/blast-ui/kit/kit.css",
    media: "desktop",
    selector: "[data-blast-ui] .pf-sx",
    property: "padding",
    value: "0 16px 12px 68px",
    reason: "The portfolio sell presets start under the coin name: the row's 8px padding, the coin link's 8px padding, its 40px tile and the 12px gap (68).",
  },
];
