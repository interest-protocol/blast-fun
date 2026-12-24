import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";
import type { ReactNode } from "react";

import { HELMET_VIEW_BOX } from "./helmet-art.ts";
import brandPaths from "@blast/core/modules/mission-control/card-renderer/brand-paths.json" with { type: "json" };
import { VERIFIED_CHECK_PATH } from "./kit/verified-check.ts";

/**
 * The canonical UI's icons: 24px line icons, stroke 1.8, drawn in
 * `currentColor`, decorative (`aria-hidden`). The geometry is the approved
 * boards' (2026-10-27): the rail glyphs from the Rail board, the bell from the
 * Topbar board, the chevrons, search and check from the System board, the rest
 * from the page boards that draw them. Sizes come from the CSS of the control
 * that holds them.
 */
function LineIcon({ children, className, strokeWidth = "1.8" }: Readonly<{ children: ReactNode; className?: string; strokeWidth?: string }>) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
      viewBox="0 0 24 24"
    >
      {children}
    </svg>
  );
}

type IconProps = Readonly<{ className?: string }>;

/** Official wallet marks; the visible wallet name supplies the accessible label. */
export const SlushLogo = (p: IconProps) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img alt="" aria-hidden="true" className={p.className} draggable={false} height={24} src="/blast-ui/wallets/slush.svg" width={24} />
);
export const NightlyLogo = (p: IconProps) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img alt="" aria-hidden="true" className={p.className} draggable={false} height={24} src="/blast-ui/wallets/nightly.png" width={24} />
);
export const ScallopLogo = (p: IconProps) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img alt="" aria-hidden="true" className={p.className} draggable={false} height={24} src="/blast-ui/wallets/scallop.png" width={24} />
);

export const MahaloLogo = (p: IconProps) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img alt="" aria-hidden="true" className={p.className} draggable={false} height={24} src="/blast-ui/wallets/mahalo.png" width={24} />
);

export const HomeIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
  </LineIcon>
);
export const ChartLineIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M3 19h18M4 14l5-5 4 3 6-7" /></LineIcon>
);

/** A coin whose place someone paid for: a megaphone, on the coin and in its Promote card. */
export const BoostedIcon = (p: IconProps) => (
  <LineIcon {...p} strokeWidth="2"><path d="M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14M8 6v8" /></LineIcon>
);

export const ChartCandlesIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M6 3v3m0 8v4m6-13v5m0 7v4m6-18v3m0 7v5" /><rect x="4" y="6" width="4" height="8" /><rect x="10" y="10" width="4" height="7" /><rect x="16" y="6" width="4" height="7" /></LineIcon>
);

export const FilterIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M4 6h16M7 12h10M10 18h4" /></LineIcon>
);

export const SearchIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </LineIcon>
);
export const SwapIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M4 8h14l-4-4M20 16H6l4 4" />
  </LineIcon>
);
export const BellIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />
  </LineIcon>
);
export const UserIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4.5 20c1-3.8 4.3-5.8 7.5-5.8s6.5 2 7.5 5.8" />
  </LineIcon>
);
export const GearIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
    <circle cx="16" cy="7" r="2.2" />
    <circle cx="10" cy="17" r="2.2" />
  </LineIcon>
);

export const PencilIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="m16 4 4 4M4 20l4.5-1L20 7.5a2.8 2.8 0 0 0-4-4L4.5 15z" />
  </LineIcon>
);

/** "pie": Portfolio (OA-41, the layer's `I.pie`). */
export const PieIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M20.5 13.5A8.5 8.5 0 1 1 10.5 3.5v10z" />
    <path d="M14 3.2a8.5 8.5 0 0 1 6.8 6.8H14z" />
  </LineIcon>
);
/** "chev": a row that goes somewhere (the account menu's profile row, OA-41). */
export const ChevronIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="m9 6 6 6-6 6" />
  </LineIcon>
);
/** "previous" and "next": a pager's steps (not disclosure; DisclosureButton owns the disclosure chevron). */
export const PreviousIcon = (p: IconProps & Readonly<{ strokeWidth?: "2" | "2.2" }>) => (
  <LineIcon {...p}>
    <path d="m15 6-6 6 6 6" />
  </LineIcon>
);
export const NextIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="m9 6 6 6-6 6" />
  </LineIcon>
);
/** "panel-left": the rail's collapse toggle. */
export const PanelLeftIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <rect height="16" rx="3" width="18" x="3" y="4" />
    <path d="M9 4v16" />
  </LineIcon>
);
/** "panel-right": the right column's collapse toggle. */
export const PanelRightIcon = ({ paneClassName, ...p }: IconProps & { paneClassName?: string }) => (
  <LineIcon {...p}>
    {paneClassName && <path className={paneClassName} d="M15 4h3a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-3Z" stroke="none" />}
    <rect height="16" rx="3" width="18" x="3" y="4" />
    <path d="M15 4v16" />
  </LineIcon>
);
export const EyeIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </LineIcon>
);
export const EyeOffIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M3 3l18 18" />
    <path d="M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3.1 3.9M6.6 6.6A17.6 17.6 0 0 0 2 12s3.6 6.5 10 6.5a9.4 9.4 0 0 0 4.2-1" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  </LineIcon>
);
export const PlusIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M12 5v14M5 12h14" />
  </LineIcon>
);
export const MinusIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M5 12h14" />
  </LineIcon>
);
/** "More" (Rail board): three filled dots. */
export const DotsIcon = (p: IconProps) => (
  <svg aria-hidden="true" className={p.className} fill="currentColor" viewBox="0 0 24 24">
    <circle cx="5" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="19" cy="12" r="1.6" />
  </svg>
);
export const CheckIcon = ({ strong = false, ...props }: IconProps & { strong?: boolean }) => (
  <LineIcon {...props} strokeWidth={strong ? "2.6" : undefined}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </LineIcon>
);
export const AlertCircleIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v5" />
    <circle cx="12" cy="16.5" r=".8" fill="currentColor" stroke="none" />
  </LineIcon>
);
/** An outline flame: a coin's sell burn. The HOT pill's filled, flickering flame is a different mark. */
export const BurnIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5Z" />
  </LineIcon>
);
export const InfoIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </LineIcon>
);
export const CloseIcon = (p: IconProps & Readonly<{ strokeWidth?: "2" | "2.2" }>) => (
  <LineIcon {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </LineIcon>
);
/** Playback (the PnL replay): play, pause, and play again from the start. */
export const PlayIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M8 5.5v13l10.5-6.5L8 5.5Z" fill="currentColor" />
  </LineIcon>
);
export const PauseIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M8.5 5.5v13M15.5 5.5v13" />
  </LineIcon>
);
export const ReplayIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" />
  </LineIcon>
);
export const ExternalIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M7 17 17 7M9 7h8v8" />
  </LineIcon>
);
/** "Report thesis": a flag. */
export const FlagIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M5 21V4" />
    <path d="M5 4h11l-2 4 2 4H5" />
  </LineIcon>
);

/** "Delete this thesis": a bin. */
export const TrashIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
  </LineIcon>
);
/** "Copy" (Sale and Blast mode boards): two stacked sheets. */
/** "Disconnect" (the Wallets menu): an arrow leaving a door. */
export const DisconnectIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M9 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3M15 16l4-4-4-4M19 12H9" />
  </LineIcon>
);
export const CopyIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <rect height="12" rx="3" width="12" x="8" y="8" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </LineIcon>
);
export const CollectIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M12 4v11m-5-5 5 5 5-5M4 20h16" /></LineIcon>
);
/** "Deposit" (Portfolio and Settings boards): an arrow down. */
export const ArrowDownIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </LineIcon>
);
/** "Bridge" (Bridge to Sui): an arrow entering a wallet through its open side. */
export const BridgeIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M8 9.5v-1A2.5 2.5 0 0 1 10.5 6h8A2.5 2.5 0 0 1 21 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 8 16.5v-1M3 12.5h10M10 9.5l3 3-3 3M17.5 12.5h.5" />
  </LineIcon>
);
/** "Withdraw" (Portfolio and Settings boards): an arrow up. */
export const ArrowUpIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </LineIcon>
);
/** "Flip" (Swap and Coin boards): the two directions of a trade, swapped. */
export const FlipIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" />
  </LineIcon>
);

export const GridIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <rect height="7" rx="1.5" width="7" x="4" y="4" />
    <rect height="7" rx="1.5" width="7" x="13" y="4" />
    <rect height="7" rx="1.5" width="7" x="4" y="13" />
    <rect height="7" rx="1.5" width="7" x="13" y="13" />
  </LineIcon>
);
/** Telegram's paper plane, as a line glyph (the rail's links row, the sale page's project links). */
export const TelegramIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="m21 4-3.2 15.4c-.2 1-.8 1.2-1.7.8l-4.6-3.4-2.2 2.1c-.3.3-.5.5-1 .5l.3-4.7 8.6-7.8c.4-.3-.1-.5-.6-.2L5.9 13.4 1.3 12c-1-.3-1-1 .2-1.5L19.8 3.4c.8-.3 1.6.2 1.2.6z" />
  </LineIcon>
);
/** The sites a profile links to: a player, a capsule, and two coins that overlap. */
export const YouTubeIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <rect height="14" rx="4" width="20" x="2" y="5" />
    <path d="m10 9 5 3-5 3z" fill="currentColor" />
  </LineIcon>
);
export const PumpFunIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <g transform="rotate(45 12 12)">
      <path d="M7 12v5a5 5 0 0 0 10 0v-5z" fill="currentColor" />
      <rect height="20" rx="5" width="10" x="7" y="2" />
    </g>
  </LineIcon>
);
export const FomoIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="8.5" cy="12" r="6" />
    <circle cx="15.5" cy="12" r="6" />
  </LineIcon>
);
/** A coin's website (Home rows): a globe. */
export const GlobeIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" />
  </LineIcon>
);
/** A link (two chain links): copying a page's address, as opposed to a wallet's or a coin's. */
export const LinkIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </LineIcon>
);
/** The list layout (Home's List and Grid switch): three lines. */
export const ListIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></LineIcon>
);
/** Quick buy's bolt, filled in `currentColor`. */
/** Sui's drop, bare, in Sui blue: the pay coin beside an amount (Home's quick buy and dock). */
export function SuiDropIcon({ className }: IconProps) {
  return <svg aria-hidden="true" className={className} fill={artworkColors.suiBlue} viewBox="0 0 300 384"><path clipRule="evenodd" d="M240.057 159.914C255.698 179.553 265.052 204.39 265.052 231.407C265.052 258.424 255.414 284.019 239.362 303.768L237.971 305.475L237.608 303.31C237.292 301.477 236.929 299.613 236.502 297.749C228.46 262.421 202.265 232.134 159.148 207.597C130.029 191.071 113.361 171.195 108.985 148.586C106.157 133.972 108.258 119.294 112.318 106.717C116.379 94.1569 122.414 83.6187 127.549 77.2831L144.328 56.7754C147.267 53.1731 152.781 53.1731 155.719 56.7754L240.073 159.914H240.057ZM266.584 139.422L154.155 1.96703C152.007-0.655678 147.993-0.655678 145.845 1.96703L33.4316 139.422L33.0683 139.881C12.3868 165.555 0 198.181 0 233.698C0 316.408 67.1635 383.461 150 383.461C232.837 383.461 300 316.408 300 233.698C300 198.181 287.613 165.555 266.932 139.896L266.568 139.438L266.584 139.422ZM60.3381 159.472L70.3866 147.164L70.6868 149.439C70.9237 151.24 71.2239 153.041 71.5715 154.858C78.0809 189.001 101.322 217.456 140.173 239.496C173.952 258.724 193.622 280.828 199.278 305.064C201.648 315.176 202.059 325.129 201.032 333.835L200.969 334.372L200.479 334.609C185.233 342.05 168.09 346.237 149.984 346.237C86.4546 346.237 34.9484 294.826 34.9484 231.391C34.9484 204.153 44.4439 179.142 60.3065 159.44L60.3381 159.472Z" fillRule="evenodd" /></svg>;
}
export function BoltIcon({ className }: IconProps) {
  return <svg aria-hidden="true" className={className} fill="currentColor" viewBox="0 0 24 24"><path d="M13.2 2 4.6 13.4h6.1L9.8 22l8.6-11.4h-6.1z" /></svg>;
}
/** "How Blast works" (map.blast.fun): a folded map. */
export const MapIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M9 4 3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5z" />
    <path d="M9 4v13.5M15 6.5V20" />
  </LineIcon>
);
/** Docs (docs.blast.fun): an open book. */
export const SunIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
  </LineIcon>
);

export const MoonIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
  </LineIcon>
);

export const DocIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M7 3h7l5 5v13H7z" />
    <path d="M14 3v5h5M10 13h6M10 17h6" />
  </LineIcon>
);

export const BookIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M2.5 5H8a4 4 0 0 1 4 4v11a3 3 0 0 0-3-3H2.5z" />
    <path d="M21.5 5H16a4 4 0 0 0-4 4v11a3 3 0 0 1 3-3h6.5z" />
  </LineIcon>
);


/** The Blast helmet (fill `#FF4C98`), from the card renderer's brand paths. */
export function HelmetMark({ className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} viewBox={HELMET_VIEW_BOX}>
      <path d={brandPaths.helmet} fill={artworkColors.blastPink} fillRule="evenodd" />
    </svg>
  );
}

/**
 * The verified check next to a name (OA-8: the account has X linked). One check means verified
 * everywhere, so this draws `VERIFIED_CHECK_PATH`, the same circle-with-a-knocked-out-check the kit
 * mark and `CoinVerifiedMark` draw; only the colour differs (`--ink` here, pink for a coin's team).
 *
 * It was a hand-typed rosette whose relative moves, rounded to one decimal, drifted around the loop:
 * 18.8 wide against 20.4 tall in a 24 box, outer points from 9.64 to 10.29, and lobes about a pixel
 * deep at the size it renders. So it read as a dark capsule rather than a seal.
 *
 * The `-3 -3 30 30` box is `CoinVerifiedMark`'s: the 24-unit circle keeps the old mark's footprint
 * and centre inside the same element, so every size and `vertical-align` that was tuned for the
 * rosette still holds. The check is a hole in the circle, not a stroke painted `var(--bg)`, so it
 * shows whatever surface is behind it instead of the page colour on a card or glass.
 */
export function VerifiedBadge({ className }: IconProps) {
  return (
    <svg aria-label="Verified" className={className} role="img" viewBox="-3 -3 30 30">
      <path className="verifiedSeal" d={VERIFIED_CHECK_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

/** Coins: the trader's own followed coins. */
export const CoinsIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="9" cy="9" r="5.5" />
    <path d="M17.6 10.2a5.5 5.5 0 1 1-7.4 7.4" />
  </LineIcon>
);

export const PeopleIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
    <path d="M16 5.2a3 3 0 0 1 0 5.6M18 14.3c1.6.7 2.6 2.3 3 4.7" />
  </LineIcon>
);

/** A person with a check: the coins the traders you follow bought (Trending's Following chip). */
export const FollowingIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M15 19a6 6 0 0 0-12 0M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM16 11l2 2 4-4" />
  </LineIcon>
);

/** The X logo, filled in `currentColor`. */
export function XLogo({ className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} fill="currentColor" viewBox="0 0 24 24">
      <path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.2-8.3L1.8 3h6.4l4.4 5.8zm-1.1 16.2h1.7L7.4 4.7H5.6z" />
    </svg>
  );
}

/** Google's "G" in its four colours. */
export function GoogleLogo({ className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24">
      <path d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" fill={artworkColors.googleBlue} />
      <path d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z" fill={artworkColors.googleGreen} />
      <path d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1A10 10 0 0 0 2 12c0 1.6.4 3.1 1.1 4.6z" fill={artworkColors.googleYellow} />
      <path d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10c.8-2.3 3-4 5.6-4z" fill={artworkColors.googleRed} />
    </svg>
  );
}

export const WalletIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <rect height="13" rx="3" width="18" x="3" y="6" />
    <path d="M16 12.5h2M3 9.5h15a3 3 0 0 1 3 3" />
  </LineIcon>
);

/** Six-point handle for direct panel manipulation. */
export const GripIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" strokeWidth="3" />
  </LineIcon>
);
