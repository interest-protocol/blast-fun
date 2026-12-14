import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";
/**
 * The phone board's own glyphs that the kit's icon sets do not draw (or draw with another path or
 * size), attribute for attribute. Decorative unless noted: the control around each carries the name.
 */
const line = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  viewBox: "0 0 24 24",
} as const;

/** The pink helmet in the phone header, 33 x 22. */
export function HelmetLogo() {
  return (
    <svg aria-hidden="true" height="22" viewBox="408.5 396.5 436.5 289.5" width="33">
      <path d="M592.67,685.01C582.57,684.71 570.86,684.14 565.50,683.68C563.48,683.50 560.41,683.27 558.67,683.15C551.22,682.67 538.55,681.41 528.67,680.17C526.38,679.88 522.62,679.43 520.33,679.16C518.04,678.89 514.67,678.44 512.83,678.16C511.00,677.88 508.38,677.49 507.00,677.30C502.48,676.67 489.24,674.38 484.00,673.32C471.22,670.73 466.07,669.54 453.16,666.18C449.26,665.16 435.74,661.14 433.83,660.42C433.10,660.15 431.97,659.73 431.33,659.49C415.69,653.71 410.79,650.22 409.68,644.07C408.93,639.91 410.13,636.44 413.47,633.17C415.44,631.23 431.36,619.07 439.46,613.32C448.47,606.92 447.78,609.02 448.04,587.17C448.31,563.88 449.32,553.92 453.15,536.67C455.17,527.57 459.45,514.19 462.72,506.77C463.06,506.00 463.33,505.30 463.33,505.20C463.33,504.46 469.20,492.70 472.08,487.67C491.93,453.02 519.87,427.89 555.67,412.49C558.51,411.26 561.21,410.14 561.67,409.99C562.12,409.84 563.32,409.40 564.33,409.01C565.34,408.62 567.07,408.01 568.17,407.65C569.27,407.30 571.37,406.61 572.83,406.13C574.30,405.65 576.02,405.14 576.67,405.00C577.31,404.86 580.16,404.14 583.00,403.41C608.08,396.91 639.93,396.38 665.37,402.03C667.09,402.42 669.10,402.86 669.83,403.01C670.57,403.16 672.37,403.61 673.83,404.01C675.30,404.41 677.27,404.93 678.20,405.18C679.14,405.43 681.24,406.11 682.87,406.68C684.50,407.26 686.28,407.85 686.83,408.00C692.62,409.58 705.97,415.57 716.00,421.09C736.26,432.24 758.01,451.71 770.61,470.00C777.52,480.02 778.32,481.29 782.03,488.00C790.57,503.46 798.26,524.59 801.02,540.17C801.18,541.08 801.55,543.11 801.85,544.67C804.60,559.34 805.95,575.80 805.99,595.19C806.01,607.55 805.67,606.92 816.87,615.24C818.54,616.49 821.76,618.94 824.04,620.69C826.31,622.45 828.78,624.32 829.53,624.86C839.62,632.10 841.64,634.02 843.02,637.63C844.53,641.61 843.37,646.96 840.34,649.99C838.08,652.26 825.44,657.84 817.33,660.15C816.51,660.39 814.11,661.11 812.00,661.75C808.02,662.97 800.97,664.95 797.50,665.82C792.88,666.99 775.85,670.74 773.17,671.19C772.62,671.28 771.57,671.50 770.83,671.66C762.11,673.66 738.21,677.59 725.00,679.19C698.83,682.37 689.67,683.17 665.67,684.35C650.21,685.11 608.75,685.48 592.67,685.01ZM610.69,619.99C611.46,619.60 612.54,618.58 613.26,617.57C613.94,616.62 616.15,613.63 618.17,610.94C620.18,608.25 622.81,604.65 624.00,602.94C625.19,601.23 628.19,597.12 630.67,593.80C633.14,590.49 636.48,585.99 638.09,583.80C639.69,581.62 643.49,576.46 646.52,572.33C649.55,568.21 652.53,564.16 653.14,563.33C660.00,553.97 668.88,542.02 673.47,535.96C675.58,533.19 674.79,528.88 671.86,527.16C670.44,526.33 670.44,526.33 655.90,526.33C642.39,526.33 641.34,526.29 641.05,525.75C640.75,525.16 640.82,524.72 643.01,514.00C644.65,505.97 644.92,504.64 647.48,491.67C650.81,474.74 650.87,474.34 650.39,472.74C649.11,468.46 643.57,466.82 640.38,469.77C639.55,470.55 633.56,478.73 628.31,486.26C626.56,488.78 623.50,493.08 621.50,495.83C619.51,498.58 616.98,502.11 615.89,503.67C614.80,505.22 613.24,507.40 612.44,508.50C611.63,509.60 609.59,512.46 607.90,514.85C606.21,517.25 603.51,521.07 601.90,523.35C600.28,525.63 597.45,529.68 595.59,532.33C593.74,534.99 590.25,539.94 587.84,543.33C579.24,555.43 578.59,556.47 578.41,558.30C578.22,560.33 579.34,562.54 581.12,563.64C582.21,564.31 582.63,564.33 596.40,564.33C610.21,564.33 610.58,564.35 611.18,565.01C611.71,565.60 611.74,565.88 611.41,567.26C611.21,568.13 610.79,570.11 610.49,571.67C609.76,575.48 608.75,580.25 607.49,585.83C607.24,586.93 606.80,589.03 606.52,590.50C605.40,596.20 604.92,598.58 604.48,600.67C604.23,601.86 603.72,604.33 603.34,606.17C602.96,608.00 602.42,610.55 602.15,611.83C601.49,614.97 601.53,615.93 602.42,617.68C603.83,620.48 607.64,621.54 610.69,619.99Z" fill={artworkColors.blastPink} fillRule="evenodd" />
    </svg>
  );
}

/** The grid and list glyphs, both drawn; kit.css shows the one `.vw-ic[data-v]` asks for. */
export function ViewGlyphs({ view }: Readonly<{ view: "list" | "grid" }>) {
  return (
    <span aria-hidden="true" className="vw-ic" data-v={view}>
      <svg {...line} aria-hidden="true" className="vw-g" height="18" strokeWidth="2" width="18">
        <path d="M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z" />
      </svg>
      <svg {...line} aria-hidden="true" className="vw-l" height="18" strokeWidth="2" width="18">
        <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
      </svg>
    </span>
  );
}

/** A rich row's link marks, 13 px: X, website, Telegram. */
export function LinkGlyph({ kind }: Readonly<{ kind: "x" | "web" | "telegram" }>) {
  const d = {
    x: "M4 4h4.5L20 20h-4.5zM19.5 4l-6.3 7.2M4.5 20l6.3-7.2",
    web: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15 15 0 0 1 4 10 15 15 0 0 1-4 10 15 15 0 0 1-4-10 15 15 0 0 1 4-10z",
    telegram: "M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5z",
  }[kind];
  return (
    <svg {...line} aria-hidden="true" height="13" strokeWidth="2" width="13">
      <path d={d} />
    </svg>
  );
}

/** The grid card's quick-buy bolt, outlined, 16 px. */
export function CardBolt() {
  return (
    <svg {...line} aria-hidden="true" height="16" strokeWidth="2" width="16">
      <path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z" />
    </svg>
  );
}

/** The tab bar's Home, Swap and Search, 24 px; Home draws pink while it is the page. */
export function TabGlyph({ kind, current = false }: Readonly<{ kind: "home" | "swap" | "search"; current?: boolean }>) {
  if (kind === "home") {
    return (
      <svg {...line} aria-hidden="true" className={current ? "th-stroke-pink-ink" : undefined} height="24"
        stroke={current ? "var(--pink-accent)" : "currentColor"} strokeWidth="1.8" width="24">
        <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
      </svg>
    );
  }
  return (
    <svg {...line} aria-hidden="true" height="24" strokeWidth="1.8" width="24">
      {kind === "swap" ? <path d="M4 8h14l-4-4M20 16H6l4 4" /> : (
        <>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </>
      )}
    </svg>
  );
}

/** The tab bar's Launch plus, 26 px, inside the pink disc that is already hidden. */
export function LaunchPlus() {
  return (
    <svg {...line} height="26" strokeWidth="2.4" width="26">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** A person: the tab bar's profile ball (15 px, under the word) and the menu's Profile row (20 px). */
export function PersonGlyph({ size }: Readonly<{ size: 15 | 20 }>) {
  return (
    <svg {...line} aria-hidden="true" height={size} strokeWidth="1.8" width={size}>
      <circle cx="12" cy="9" r="3.5" />
      <path d="M5.5 19.5a6.5 6.5 0 0 1 13 0" />
    </svg>
  );
}

/** The menu row's bell, at the row glyph size the board draws (20px, like PersonGlyph). */
export function MenuBell() {
  return (
    <svg {...line} aria-hidden="true" height="20" strokeWidth="1.8" width="20">
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />
    </svg>
  );
}

/** The profile menu's Quick buy bolt, 20 px. */
export function MenuBolt() {
  return (
    <svg {...line} aria-hidden="true" height="20" strokeWidth="1.9" width="20">
      <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
    </svg>
  );
}

/** The three Home lists' glyphs, as the filter sheet's Tabs row lists them in order. */
export const LIST_GLYPH = {
  launches: "M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.2 2.2 0 0 0-2.9-.1zM12 15l-3-3a22 22 0 0 1 2-4A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22 22 0 0 1-4 2zM9 12H4s.5-3 2-4c1.6-1.1 5 0 5 0M12 15v5s3-.5 4-2c1.1-1.6 0-5 0-5",
  trending: "M22 7l-8.5 8.5-5-5L2 17M16 7h6v6",
  posts: "M4 10v4h3l9 5V5l-9 5zM7 14l1 5h2.5l-.8-4.4M19 9.5a3 3 0 0 1 0 5",
} as const;

/** One list's glyph in the Tabs row, sized by kit.css (`.tb-ord svg`). */
export function ListGlyph({ list }: Readonly<{ list: keyof typeof LIST_GLYPH }>) {
  return (
    <svg {...line} strokeWidth="1.8">
      <path d={LIST_GLYPH[list]} />
    </svg>
  );
}

/** The Tabs row's trailing chevron. */
export function RowChevron() {
  return (
    <svg {...line} aria-hidden="true" className="tb-chv" strokeWidth="1.8">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

/** The Quick buy sheet's title glyph, a bag, 20 px. */
export function BagGlyph() {
  return (
    <svg {...line} aria-hidden="true" height="20" strokeWidth="1.9" width="20">
      <path d="M6 7h12l1 13H5zM9 7V6a3 3 0 0 1 6 0v1" />
    </svg>
  );
}

/** The wallet before a balance (Quick buy's Amount row), 14 px. */
export function WalletGlyph() {
  return (
    <svg {...line} aria-hidden="true" height="14" strokeWidth="2" width="14">
      <path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2M3 6v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-3" />
    </svg>
  );
}

/** The warning before a red line (the wallet holds less), 15 px. */
export function AlertGlyph() {
  return (
    <svg {...line} aria-hidden="true" height="15" strokeWidth="2" width="15">
      <path d="M12 9v4M12 17h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    </svg>
  );
}
