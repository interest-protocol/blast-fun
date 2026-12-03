/**
 * The wallet's own glyphs from the boards (Main.dc.html `#wal-sheet`, Mobile.dc.html `#wl-sheet` and
 * `#ws-sheet`), attribute for attribute. Decorative: the control around each carries the name.
 */
const line = {
  "aria-hidden": true,
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  viewBox: "0 0 24 24",
} as const;

export type WalletTab = "deposit" | "withdraw" | "bridge";

/** Deposit, Withdraw and Bridge as the phone wallet draws them (the action buttons and the flow sheet's title). */
export const WALLET_ACTION_PATH: Readonly<Record<WalletTab, string>> = {
  deposit: "M12 4v11M7 10l5 5 5-5M5 20h14",
  withdraw: "M12 20V9M7 14l5-5 5 5M5 4h14",
  bridge: "M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4",
};

/** A wallet action's glyph: no size on the action buttons (`.k-btn svg` sizes it), 20 px in the flow sheet's title. */
export function ActionGlyph({ tab, title = false }: Readonly<{ tab: WalletTab; title?: boolean }>) {
  return title ? (
    <svg {...line} height="20" strokeWidth="2" width="20">
      <path d={WALLET_ACTION_PATH[tab]} />
    </svg>
  ) : (
    <svg {...line} strokeWidth="2">
      <path d={WALLET_ACTION_PATH[tab]} />
    </svg>
  );
}

/** The deposit copy button's two faces: the copy glyph, then the check for 1.4 s. */
export function CopyGlyph() {
  return (
    <svg {...line} height="16" strokeWidth="1.8" width="16">
      <rect height="11" rx="2.5" width="11" x="9" y="9" />
      <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
    </svg>
  );
}

export function CopiedGlyph() {
  return (
    <svg {...line} className="ok-in" height="16" strokeWidth="2.4" width="16">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

/** The coin chip's chevron (opens the coin list again). */
export function ChipChevron() {
  return (
    <svg {...line} height="16" strokeWidth="1.8" width="16">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** The Done screen's big green check (`.k-ok.lg`). */
export function SentCheck() {
  return (
    <svg {...line} className="k-ok lg" strokeWidth="2">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}
