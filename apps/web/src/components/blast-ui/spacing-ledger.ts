/**
 * Exceptions to the 8-point spacing guard (`spacing-scale.test.ts`). Each entry is one
 * declaration that is derived from other geometry rather than chosen (a centring offset,
 * a logo's aspect, the height it sticks under), with the reason.
 * An entry that matches nothing fails the test, and so does a ledger longer than
 * `LEDGER_CAP`: fix the value before reaching for an entry.
 */
export type LedgerEntry = {
  file: string;
  /** "phone" (inside max-width 760px), "desktop" (inside kit.css's `not all and (max-width:760px)`) or "" (neither). */
  media: "phone" | "desktop" | "";
  selector: string;
  property: string;
  value: string;
  reason: string;
};

export const LEDGER_CAP = 13;

export const SPACING_LEDGER: readonly LedgerEntry[] = [
  {
    file: "src/components/blast-ui/kit/kit.css",
    media: "phone",
    selector: "[data-blast-ui] .mn-st",
    property: "top",
    value: "60px",
    reason: "The original kit pins its tabs at 60px. PhoneTabs.module.css uses the shared header height.",
  },
  {
    file: "src/components/blast-ui/kit/kit.css",
    media: "desktop",
    selector: "[data-blast-ui] .flt-rng",
    property: "margin",
    value: "0 10px",
    reason: "Half the 20px range thumb, so the thumb's centre reaches each end of the track (its ::before bar runs -10px past both sides).",
  },
  {
    file: "src/components/blast-ui/kit/kit.css",
    media: "desktop",
    selector: "[data-blast-ui] .pf-sx",
    property: "padding",
    value: "0 16px 12px 68px",
    reason: "The portfolio sell presets start under the coin name: the row's 8px padding, the coin link's 8px padding, its 40px tile and the 12px gap (68).",
  },
  {
    file: "src/components/blast-ui/AppShell.module.css",
    media: "",
    selector: ".rail .navItem.navItem[data-ui-button]",
    property: "--control-pad",
    value: "calc((3rem - 1.125rem) / 2)",
    reason: "Centres the rail's 18px icons in its 48px rows.",
  },
  {
    file: "src/components/blast-ui/AppShell.module.css",
    media: "phone",
    selector: ".topbar .mark",
    property: "width",
    value: "2.0625rem",
    reason: "The wordmark keeps its artwork's aspect at 22px high.",
  },
  {
    file: "src/components/blast-ui/AppShell.module.css",
    media: "",
    selector: ".mark",
    property: "width",
    value: "2.125rem",
    reason: "The helmet artwork keeps its 3:2 aspect at 23px high (34 x 23).",
  },
];
