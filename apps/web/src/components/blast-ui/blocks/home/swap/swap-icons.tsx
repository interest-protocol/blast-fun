/*
 * The board's Swap dialog glyphs, path for path (Main.dc.html, the `sw-*` dialog). Each is
 * decorative; the control around it carries the name. They belong in kit/icons.tsx once the kit
 * owner takes them (asked in notes/swap.md).
 */
type IconProps = Readonly<{ className?: string }>;

const line = {
  "aria-hidden": true,
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  viewBox: "0 0 24 24",
} as const;

/** The open-the-picker caret on a coin button and on Select coin (16 px). */
export function CoinCaret() {
  return (
    <svg {...line} height="16" strokeWidth="1.8" width="16">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** The flip arrow between You pay and You get (18 px). */
export function FlipArrow() {
  return (
    <svg {...line} height="18" strokeWidth="2" width="18">
      <path d="M12 5v14M6 13l6 6 6-6" />
    </svg>
  );
}

/** The wallet before the pay coin's balance (14 px). */
export function WalletGlyph({ className }: IconProps) {
  return (
    <svg {...line} className={className} height="14" strokeWidth="2" width="14">
      <path d={GROUP_ICON.yours} />
    </svg>
  );
}

/** The picker's group heads: Recent (clock), Yours (wallet), Trending (flame), Results (lens). */
export const GROUP_ICON = {
  recent: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  yours: "M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2M3 6v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-3",
  trending: "M12 22c4 0 7-2.8 7-7 0-3.5-2.4-6.2-4.2-8-.4 2.1-1.6 3.4-2.8 3.4C12 7.6 10.6 4.4 8 2c0 4.2-3 6.7-3 11 0 5 3 9 7 9Z",
  results: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-3.5-3.5",
} as const;

export function GroupGlyph({ group }: Readonly<{ group: keyof typeof GROUP_ICON }>) {
  return (
    <svg {...line} strokeWidth="1.8">
      <path d={GROUP_ICON[group]} />
    </svg>
  );
}
