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

export const LEDGER_CAP = 17;

export const SPACING_LEDGER: readonly LedgerEntry[] = [
  {
    file: "src/components/blast-ui/kit/kit.css",
    media: "phone",
    selector: "[data-blast-ui] .mn-st",
    property: "top",
    value: "60px",
    reason: "The phone tabs stick under the 60px phone header (PhoneHeader.module.css, useStuck in PhoneHome.tsx).",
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
    selector: ".rail",
    property: "--rail-footer-padding",
    value: "calc((3rem - 1.125rem) / 2)",
    reason: "Centres the rail's 18px glyphs in its 48px rows.",
  },
  {
    file: "src/components/blast-ui/AppShell.module.css",
    media: "",
    selector: ".rail .navItem.navItem[data-ui-button]",
    property: "--control-pad",
    value: "calc((3rem - 1.125rem) / 2)",
    reason: "Centres the rail's 18px icons in its 48px rows, under the logo.",
  },
  {
    file: "src/components/blast-ui/AppShell.module.css",
    media: "",
    selector: ".rail .badgeDot",
    property: "top",
    value: "calc((var(--rail-row) - 1.125rem) / 2 - 0.5rem)",
    reason: "Puts the badge on the 18px icon's top edge, whatever the row height.",
  },
  {
    file: "src/components/blast-ui/AppShell.module.css",
    media: "",
    selector: ".rail .badgeDot",
    property: "left",
    value: "calc((3rem + 1.125rem) / 2 - 0.5rem)",
    reason: "Puts the badge on the centred 18px icon's right edge.",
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
    file: "src/components/blast-ui/blocks/coin/CoinRow.module.css",
    media: "",
    selector: ".copy.copy[data-ui-button]",
    property: "margin",
    value: "calc((1.375rem - 2.75rem) / 2)",
    reason: "A touch screen grows the 22px copy button to 44px without moving its neighbours.",
  },
  {
    file: "src/components/blast-ui/blocks/home/desktop/DesktopRail.module.css",
    media: "",
    selector: ".logo",
    property: "width",
    value: "2.125rem",
    reason: "The logo keeps its artwork's aspect at 23px high.",
  },
  {
    file: "src/components/blast-ui/blocks/home/desktop/DesktopRail.module.css",
    media: "",
    selector: ".nav",
    property: "padding",
    value: "0 calc((3rem - 1.125rem) / 2)",
    reason: "Centres the rail's 18px icons in its 48px rows, under the logo.",
  },
  {
    file: "src/components/blast-ui/blocks/home/desktop/DesktopRail.module.css",
    media: "",
    selector: ".rail .nav",
    property: "padding",
    value: "0 calc((3rem - 1.125rem) / 2)",
    reason: "Centres the rail's 18px icons in its 48px rows, under the logo.",
  },
  {
    file: "src/components/blast-ui/blocks/home/desktop/DesktopRail.module.css",
    media: "",
    selector: ".nav > .ball",
    property: "margin-inline",
    value: "calc((1.125rem - 1.75rem) / 2)",
    reason: "Centres the 28px profile ball on the 18px icon column.",
  },
  {
    file: "src/components/blast-ui/blocks/home/desktop/DesktopRail.module.css",
    media: "",
    selector: ".nav > .bolt",
    property: "margin-inline",
    value: "calc((1.125rem - .75rem) / 2)",
    reason: "Centres the 12px bolt on the 18px icon column.",
  },
  {
    file: "src/components/blast-ui/AppShell.module.css",
    media: "",
    selector: ".mark",
    property: "width",
    value: "2.125rem",
    reason: "The helmet artwork keeps its 3:2 aspect at 23px high (34 x 23).",
  },
  {
    file: "src/components/blast-ui/AppShell.module.css",
    media: "",
    selector: ".railBrand",
    property: "padding",
    value: "0 calc((3rem - 2.125rem) / 2)",
    reason: "Centres the 34px helmet in the rail's 48px column, over the icons below it.",
  },
  {
    file: "src/components/blast-ui/blocks/home/desktop/DesktopRail.module.css",
    media: "",
    selector: ".brand",
    property: "padding",
    value: "0 calc((3rem - 2.125rem) / 2)",
    reason: "Centres the 34px helmet in the rail's 48px column, as the shell rail does, so it does not move at the handoff.",
  },
];
