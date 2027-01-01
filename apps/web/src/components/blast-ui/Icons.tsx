import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";
import type { ReactNode } from "react";

import { HELMET_VIEW_BOX } from "./helmet-art.ts";
import brandPaths from "@blast/core/modules/mission-control/card-renderer/brand-paths.json" with { type: "json" };
import { VERIFIED_CHECK_PATH } from "./kit/verified-check.ts";

/**
 * Every icon the app draws, once: one picture per meaning, imported from here everywhere. A 24-unit
 * box, stroke 1.8 (`strokeWidth` for a heavier check or a small size), `currentColor`, decorative
 * (`aria-hidden`; the control around it carries the name). The drawing sits in the middle of its own
 * box, so no page has to nudge it (`Icons.test.tsx`), and a second copy elsewhere is a lint error
 * (`blast-ui/shared-patterns`). The CSS of the control sets the size, or `size` does.
 *
 * What they mean: bolt = Quick Buy and Blast mode, coins = your coins and what a quick buy spends,
 * helmet = Blast, check = verified or done, megaphone = boosted, plus = launch or add,
 * funnel = filter rows, sliders = settings, tray = something to claim.
 */
export type IconProps = Readonly<{ className?: string; size?: number; strokeWidth?: number | string }>;

function LineIcon({ children, className, size, strokeWidth = 1.8 }: IconProps & Readonly<{ children: ReactNode }>) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
      viewBox="0 0 24 24"
      width={size}
    >
      {children}
    </svg>
  );
}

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

/** The Indicators button's: a function of x. */
export const IndicatorsIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M13 4.5c-2.6-1-4.3.3-4.7 2.8L6.5 17c-.4 2.4-1.7 3.4-3.5 2.8M5 10h7M14 12.5l6.5 7M20.5 12.5l-6.5 7" /></LineIcon>
);

/** The chart's other ways to draw a price: hollow candles, bars, a line, a line over a filled area. */
export const PriceTraceIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m3 18 6-7 4 4 8-9" /></LineIcon>
);
export const HollowCandlesIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M8 3.5V7M8 15v5.5M16 3.5v4M16 17v3.5" /><rect height="8" rx="1" width="5" x="5.5" y="7" /><rect height="9.5" rx="1" width="5" x="13.5" y="7.5" /></LineIcon>
);
export const ChartBarsIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M8 4v16M4.5 8H8M8 16h3.5M16 4v16M12.5 14H16M16 8h3.5" /></LineIcon>
);
export const ChartAreaIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m3.5 13.5 5-5 4 3 8-7v15h-17z" /></LineIcon>
);
/** The Draw menu's tools: a level across the chart, a line between two points, a measured box. */
export const PriceLineIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M3 12h6M15 12h6" /><circle cx="12" cy="12" r="2.5" /></LineIcon>
);
export const TrendLineIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M7 17 17 7" /><circle cx="5" cy="19" r="2" /><circle cx="19" cy="5" r="2" /></LineIcon>
);
export const MeasureIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m3.5 15.5 12-12 5 5-12 12zM7 12l2 2M10 9l2 2M13 6l2 2" /></LineIcon>
);
export const CameraIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M8.2 6.5 9.5 4.5h5l1.3 2h2.7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z" /><circle cx="12" cy="13" r="3.5" /></LineIcon>
);

/** A coin whose place someone paid for: a megaphone, on the coin and in its Promote card. */
export const BoostedIcon = (p: IconProps) => (
  <LineIcon {...p} strokeWidth="2"><path d="M11 5.5a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 3.5v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 13.5H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2zM6 13.5a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4 8 8 0 0 1-1.6-4.8M8 5.5v8" /></LineIcon>
);

export const ChartCandlesIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M6 3v3m0 8v4m6-13v5m0 7v4m6-18v3m0 7v5" /><rect x="4" y="6" width="4" height="8" /><rect x="10" y="10" width="4" height="7" /><rect x="16" y="6" width="4" height="7" /></LineIcon>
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
  <LineIcon {...p}><path d="M6 14.5v-5a6 6 0 1 1 12 0v5l1.5 2h-15zM10 18.5a2 2 0 0 0 4 0" /></LineIcon>
);
export const UserIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4.5 20c1-3.8 4.3-5.8 7.5-5.8s6.5 2 7.5 5.8" />
  </LineIcon>
);
export const BackspaceIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M10 5a2 2 0 0 0-1.344.519l-6.328 5.74a1 1 0 0 0 0 1.481l6.328 5.741A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zM12 9l6 6M18 9l-6 6" />
  </LineIcon>
);

export const PencilIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m15.6 4.6 4 4M3.6 20.6l4.5-1L19.6 8.1a2.8 2.8 0 0 0-4-4L4.1 15.6z" /></LineIcon>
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
export const PreviousIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="m15 6-6 6 6 6" />
  </LineIcon>
);
export const NextIcon = ChevronIcon;
/** Opens what is under it: a menu, a coin picker, more of a list. */
export const ChevronDownIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m6 9 6 6 6-6" /></LineIcon>
);
/** "panel-right": the right column's collapse toggle. */
export const PanelRightIcon = ({ paneClassName, ...p }: IconProps & { paneClassName?: string }) => (
  <LineIcon {...p}>
    {paneClassName && <path className={paneClassName} d="M15 4h3a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-3Z" stroke="none" />}
    <rect height="16" rx="3" width="18" x="3" y="4" />
    <path d="M15 4v16" />
  </LineIcon>
);
/** "chevrons-right": sends the panels beside a list off its right edge. */
export const HideRightIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="m6 6 6 6-6 6M12 6l6 6-6 6" />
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
  <svg aria-hidden="true" className={p.className} fill="currentColor" height={p.size} viewBox="0 0 24 24" width={p.size}>
    <circle cx="5" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="19" cy="12" r="1.6" />
  </svg>
);
/** The caret of a coin button: the kit's coin button is its own control, so it is not a `DisclosureButton`'s chevron. */
export const CoinCaretIcon = ({ size = 16, ...p }: IconProps) => <ChevronDownIcon {...p} size={size} />;
/** Done, chosen or allowed. A small or filled mark takes a heavier stroke. */
export const CheckIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></LineIcon>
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
  <LineIcon {...p}><path d="M8.5 14A2.5 2.5 0 0 0 11 11.5c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3A2.5 2.5 0 0 0 8.5 14Z" /></LineIcon>
);
export const InfoIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </LineIcon>
);
export const CloseIcon = (p: IconProps) => (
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
  <LineIcon {...p}><path d="M6.5 20.5v-17h11l-2 4 2 4h-11" /></LineIcon>
);

/** "Delete this thesis": a bin. */
export const UndoIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></LineIcon>
);
export const RedoIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></LineIcon>
);

export const TrashIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
  </LineIcon>
);
/** Log out, and disconnect a wallet: an arrow leaving a door. */
export const LogOutIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M9.5 20h-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3M15.5 16l4-4-4-4M19.5 12h-10" /></LineIcon>
);
export const CopyIcon = (p: IconProps) => (
  <LineIcon {...p}><rect height="11" rx="2.5" width="11" x="9" y="9" /><path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" /></LineIcon>
);
/** Money to claim: an arrow into a tray. */
export const CollectIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M12 3.5v8M8.5 8l3.5 3.5L15.5 8M3.5 13v5.5a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2V13h-4.8l-1.5 2.8H9.8L8.3 13z" /></LineIcon>
);
/** "Deposit" (Portfolio and Settings boards): an arrow down. */
export const ArrowDownIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </LineIcon>
);
/** "Bridge" (Bridge to Sui): an arrow entering a wallet through its open side. */
export const BridgeIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M8 9V8a2.5 2.5 0 0 1 2.5-2.5h8A2.5 2.5 0 0 1 21 8v8a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 8 16v-1M3 12h10M10 9l3 3-3 3M17.5 12h.5" /></LineIcon>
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

/** Which columns a table shows. */
export const ColumnsIcon = (p: IconProps) => (
  <LineIcon {...p}><rect height="16" rx="2.5" width="18" x="3" y="4" /><path d="M9 4v16M15 4v16" /></LineIcon>
);

/** The shape of the board: columns side by side and one over another. */
export const LayoutIcon = (p: IconProps) => (
  <LineIcon {...p}><rect height="16" rx="2.5" width="18" x="3" y="4" /><path d="M10 4v16M10 12h11" /></LineIcon>
);

export const GridIcon = (p: IconProps) => (
  <LineIcon {...p}><rect height="6.5" rx="1.5" width="6.5" x="4" y="4" /><rect height="6.5" rx="1.5" width="6.5" x="13.5" y="4" /><rect height="6.5" rx="1.5" width="6.5" x="4" y="13.5" /><rect height="6.5" rx="1.5" width="6.5" x="13.5" y="13.5" /></LineIcon>
);
/** Telegram's paper plane, as a line glyph (the rail's links row, the sale page's project links). */
export const TelegramIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M21 4 3 11l6 2.5M21 4l-3 16-9-6.5M21 4 9 13.5V19l3-3" /></LineIcon>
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
/** Sui's drop, bare, in Sui blue: the pay coin beside an amount (Home's quick buy and dock). */
export function SuiDropIcon({ className }: Readonly<{ className?: string }>) {
  return <svg aria-hidden="true" className={className} fill={artworkColors.suiBlue} viewBox="0 0 300 384"><path clipRule="evenodd" d="M240.057 159.914C255.698 179.553 265.052 204.39 265.052 231.407C265.052 258.424 255.414 284.019 239.362 303.768L237.971 305.475L237.608 303.31C237.292 301.477 236.929 299.613 236.502 297.749C228.46 262.421 202.265 232.134 159.148 207.597C130.029 191.071 113.361 171.195 108.985 148.586C106.157 133.972 108.258 119.294 112.318 106.717C116.379 94.1569 122.414 83.6187 127.549 77.2831L144.328 56.7754C147.267 53.1731 152.781 53.1731 155.719 56.7754L240.073 159.914H240.057ZM266.584 139.422L154.155 1.96703C152.007-0.655678 147.993-0.655678 145.845 1.96703L33.4316 139.422L33.0683 139.881C12.3868 165.555 0 198.181 0 233.698C0 316.408 67.1635 383.461 150 383.461C232.837 383.461 300 316.408 300 233.698C300 198.181 287.613 165.555 266.932 139.896L266.568 139.438L266.584 139.422ZM60.3381 159.472L70.3866 147.164L70.6868 149.439C70.9237 151.24 71.2239 153.041 71.5715 154.858C78.0809 189.001 101.322 217.456 140.173 239.496C173.952 258.724 193.622 280.828 199.278 305.064C201.648 315.176 202.059 325.129 201.032 333.835L200.969 334.372L200.479 334.609C185.233 342.05 168.09 346.237 149.984 346.237C86.4546 346.237 34.9484 294.826 34.9484 231.391C34.9484 204.153 44.4439 179.142 60.3065 159.44L60.3381 159.472Z" fillRule="evenodd" /></svg>;
}
/** Quick Buy and Blast mode: the bolt, filled in `currentColor`. Nothing else is a bolt (the Blast mark is the helmet). */
export function BoltIcon({ className, size }: IconProps) {
  return <svg aria-hidden="true" className={className} fill="currentColor" height={size} viewBox="0 0 24 24" width={size}><path d="M13.7 2 5.1 13.4h6.1L10.3 22l8.6-11.4h-6.1z" /></svg>;
}
/** "How Blast works" (map.blast.fun): a folded map. */
export const MapIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M9 4 3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5z" />
    <path d="M9 4v13.5M15 6.5V20" />
  </LineIcon>
);
export const SunIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
  </LineIcon>
);

/** A document: the docs, a coin's audit, a published plan. */
export const DocIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M6 3h7l5 5v13H6zM13 3v5h5M9 13h6M9 17h6" /></LineIcon>
);

/** A guide: an open book. */
export const BookIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M2.5 4.5H8a4 4 0 0 1 4 4v11a3 3 0 0 0-3-3H2.5zM21.5 4.5H16a4 4 0 0 0-4 4v11a3 3 0 0 1 3-3h6.5z" /></LineIcon>
);


/** The Blast helmet, `size` tall (fill `#FF4C98`), from the card renderer's brand paths. */
export function HelmetMark({ className, size }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} height={size} viewBox={HELMET_VIEW_BOX} width={size && size * 1.5}>
      <path d={brandPaths.helmet} fill={artworkColors.blastPink} fillRule="evenodd" />
    </svg>
  );
}

/** The helmet's outline, then the bolt cut out of it. */
const HELMET_BOLT = brandPaths.helmet.slice(brandPaths.helmet.lastIndexOf("M"));

/** The helmet with a second bolt, in the hole of its own, for the header to show alone while Blast mode is on. */
export function HelmetBoltMark() {
  return (
    <svg aria-hidden="true" fill={artworkColors.blastPink} viewBox={HELMET_VIEW_BOX}>
      <path d={brandPaths.helmet} data-part="helmet" fillRule="evenodd" />
      <path d={HELMET_BOLT} data-part="bolt" />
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
export function VerifiedBadge({ className, size }: IconProps) {
  return (
    <svg aria-label="Verified" className={className} height={size} role="img" viewBox="-3 -3 30 30" width={size}>
      <path className="verifiedSeal" d={VERIFIED_CHECK_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

/** Coins: the trader's own followed coins, and Quick Buy Settings, where they set what each quick buy spends. */
export const CoinsIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <circle cx="9" cy="9" r="5.5" />
    <path d="M17.6 10.2a5.5 5.5 0 1 1-7.4 7.4" />
  </LineIcon>
);

export const PeopleIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /><circle cx="9" cy="7" r="4" /></LineIcon>
);

/** Follow this person: a person with a plus. */
export const FollowIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M14.5 20a6 6 0 0 0-12 0M8.5 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM18.5 9v6M15.5 12h6" /></LineIcon>
);

/** Followed, a person with a check: the coins you follow and the coins people you follow bought (Home's Following chip). */
export const FollowingIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M14.5 20a6 6 0 0 0-12 0M8.5 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM15.5 12l2 2 4-4" /></LineIcon>
);

/** The X logo, filled in `currentColor`. */
export function XLogo({ className, size }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} fill="currentColor" height={size} viewBox="0 0 24 24" width={size}>
      <path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.2-8.3L2 3h6.4l4.4 5.8zm-1.1 16.2h1.7L7.4 4.7H5.6z" />
    </svg>
  );
}

/** Google's "G" in its four colours. */
export function GoogleLogo({ className, size }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} height={size} viewBox="0 0 24 24" width={size}>
      <path d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" fill={artworkColors.googleBlue} />
      <path d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z" fill={artworkColors.googleGreen} />
      <path d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1A10 10 0 0 0 2 12c0 1.6.4 3.1 1.1 4.6z" fill={artworkColors.googleYellow} />
      <path d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10c.8-2.3 3-4 5.6-4z" fill={artworkColors.googleRed} />
    </svg>
  );
}

/** A wallet, and the money in it. */
export const WalletIcon = (p: IconProps) => (
  <LineIcon {...p}><rect height="13" rx="3" width="18" x="3" y="5.5" /><path d="M16 12h2M3 9h15a3 3 0 0 1 3 3" /></LineIcon>
);

/** Six-point handle for direct panel manipulation. */
export const GripIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" strokeWidth="3" />
  </LineIcon>
);

/** Filters, and the account's Settings. */
/** Standard filter funnel. A filled funnel marks an active filter. */
export const FunnelIcon = ({ active, ...p }: IconProps & { active?: boolean }) => (
  <LineIcon {...p}><path d="M3 4h18l-7 9v7h-4v-7z" fill={active ? "currentColor" : "none"} /></LineIcon>
);

export const SlidersIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></LineIcon>
);

/** The order of tabs or rows: one arrow up, one down. */
export const SortIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M8 19V5M8 5 5 8M8 5l3 3M16 5v14M16 19l-3-3M16 19l3-3" /></LineIcon>
);

export const SoundIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></LineIcon>
);

export const SoundOffIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="m16 9 5 5M21 9l-5 5" /></LineIcon>
);

/** The account menu's Shortcuts row. */
export const KeyboardIcon = (p: IconProps) => (
  <LineIcon {...p}><rect height="12" rx="2" width="20" x="2" y="6" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></LineIcon>
);

/** Going up: Trending, the Top 10, a rush of buys. The flame is the HOT tag's alone. */
export const TrendIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m22 7-8.5 8.5-5-5L2 17M16 7h6v6" /></LineIcon>
);

/** A day to go to. */
export const CalendarIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <rect x="4" y="5" width="16" height="15" rx="2.5" /><path d="M4 9.5h16M8.5 3v4M15.5 3v4" />
  </LineIcon>
);

/** A time: when it was, how long it takes, what was recent. */
export const ClockIcon = (p: IconProps) => (
  <LineIcon {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></LineIcon>
);

/** What happened before: a clock running back. */
export const HistoryIcon = ({ size = 20, ...p }: IconProps) => (
  <LineIcon {...p} size={size}><path d="M3 4v5h5M3.5 9a9 9 0 1 1 .6 7.2M12 7v5l3 2" /></LineIcon>
);

/** Reads the figures again. */
export const RefreshIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 17.9 17" /></LineIcon>
);

/** Money going back to where it came from. */
export const RefundIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M8 4 3 9l5 5M4 9h11a5.5 5.5 0 0 1 0 11H9" /></LineIcon>
);

/** The padlock, also the Vested concept's glyph (blocks/coin/wallet-concepts.tsx). */
export const LOCK_SHAPE = <><rect x="4" y="10" width="16" height="11" rx="2.5" /><path d="M7.5 10V7.5a4.5 4.5 0 0 1 9 0V10M12 14.5v2" /></>;

/** Vesting, a private profile, a sale only some can enter. */
export const LockIcon = ({ size = 20, ...p }: IconProps) => <LineIcon {...p} size={size}>{LOCK_SHAPE}</LineIcon>;

/** Checked terms: a shield with a check. */
export const ShieldIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M12 2 4 5v6c0 5 3.5 8.5 8 11 4.5-2.5 8-6 8-11V5zM8.5 11.5l2.5 2.5 4.5-5" /></LineIcon>
);

/** The Airdrop tool: a parachute carrying a crate. */
export const AirdropIcon = ({ size = 20, ...p }: IconProps) => (
  <LineIcon {...p} size={size}>
    <path d="M3 10.5a9 8 0 0 1 18 0c-1.5-1.3-3-1.3-4.5 0-1.5-1.3-3-1.3-4.5 0-1.5-1.3-3-1.3-4.5 0-1.5-1.3-3-1.3-4.5 0Z" />
    <path d="m3 10.5 7 7.5M21 10.5 14 18M12 10.5V18" />
    <rect x="9.5" y="18" width="5" height="3.5" rx="1" />
  </LineIcon>
);

/** The three podium steps, crowned at the centre. */
export const LeaderboardIcon = ({ size = 20, ...p }: IconProps) => (
  <LineIcon {...p} size={size}>
    <path d="M8.5 21.1V10.6a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v10.5M8.5 12.6h-5a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h17a1 1 0 0 0 1-1v-4.5a1 1 0 0 0-1-1h-5" />
    <path d="m9 3.6 1 3h4l1-3-1.8 1.1L12 2.6l-1.2 2.1Z" fill="currentColor" strokeWidth="1.2" />
  </LineIcon>
);

/** A letter: Invites. */
export const InvitesIcon = (p: IconProps) => (
  <LineIcon {...p}><rect height="14" rx="2.5" width="18" x="3" y="5" /><path d="m3.5 7.5 8.5 6 8.5-6" /></LineIcon>
);

/** A gift: the Rewards page. */
export const GiftIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M4 12v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8M12 8v13" /><rect height="4" rx="1" width="18" x="3" y="8" /><path d="M12 8C11 4.7 9.4 3 7.6 3a2.5 2.5 0 0 0 0 5M12 8c1-3.3 2.6-5 4.4-5a2.5 2.5 0 0 1 0 5" /></LineIcon>
);

/** A word to say: a reply, a thesis. */
export const ReplyIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l.9-4.4A8 8 0 1 1 20 12z" /></LineIcon>
);

/** The cheer under a post (OA-5). Its first path is the body the pressed state fills. A graduated coin wears `StageIcon`'s rocket. */
export const RocketIcon = (p: IconProps) => (
  <LineIcon {...p}>
    <path d="M15.1 5.15c2.5-1 4.5-1 5-.5s.5 2.5-.5 5l-6 6.5-4.5-4.5z" />
    <path d="M5.6 15.65c-1.5 1.2-2 4-2 4s2.8-.5 4-2" />
    <path d="m9.1 11.65-2.5-.5 2-2.5h3.5M13.6 16.15l.5 2.5 2.5-2v-3.5" />
  </LineIcon>
);

/** Share: an arrow out of a tray. */
export const ShareIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></LineIcon>
);

/** Put a file or a list in: an arrow up from a line. */
export const UploadIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 20h14" /></LineIcon>
);

/** Save a file or a picture: an arrow down to a line. */
export const DownloadIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" /></LineIcon>
);

export const ImageIcon = (p: IconProps) => (
  <LineIcon {...p}><rect height="16" rx="4" width="16" x="4" y="4" /><circle cx="9.5" cy="9.5" r="1.6" /><path d="m20 15-4.5-4.5L6 20" /></LineIcon>
);

/** A trade as a picture to share. */
export const CardIcon = (p: IconProps) => (
  <LineIcon {...p}><rect x="6" y="2.5" width="15" height="18" rx="3" /><path d="M3 6.5v12a3 3 0 0 0 3 3h11M9 14.5l3-4 3 2 3-4" /></LineIcon>
);

/** The chart to the whole page, and back. */
export const ExpandIcon = ({ expanded, ...p }: IconProps & Readonly<{ expanded: boolean }>) => (
  <LineIcon {...p}><path d={expanded ? "M9 4v5H4m11-5v5h5M9 20v-5H4m11 5v-5h5" : "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"} /></LineIcon>
);

/** This page in a small window of its own. */
export const FloatingWindowIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M10 19H5.5A2.5 2.5 0 0 1 3 16.5V7.5A2.5 2.5 0 0 1 5.5 5h13A2.5 2.5 0 0 1 21 7.5V10" /><rect x="13" y="13" width="8" height="6" rx="1.5" /></LineIcon>
);

/** How long ago a coin launched: a sprout. */
export const AgeIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M12 20.5V11M12 13C12 9 9 6.5 3.5 6.5 3.5 10.5 6.5 13 12 13M12 11c0-4.5 3-7.5 8.5-7.5C20.5 8 17.5 11 12 11" /></LineIcon>
);

/** Who made the coin: a chef's hat. */
export const DevIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M7 13.5a4.5 4.5 0 1 1 1.2-8.6 4.5 4.5 0 0 1 7.6 0A4.5 4.5 0 1 1 17 13.5V20.5H7zM7 17h10" /></LineIcon>
);

/** Wallets that move together: three joined dots. */
export const BundleIcon = (p: IconProps) => (
  <LineIcon {...p}><circle cx="12" cy="5.5" r="2.5" /><circle cx="5.5" cy="18" r="2.5" /><circle cx="18.5" cy="18" r="2.5" /><path d="m10.8 7.7-4.1 8M13.2 7.7l4.1 8M8 18h8" /></LineIcon>
);

/** Keep a coin at the top of the list; filled once it is kept. */
export const PinIcon = ({ filled = false, ...p }: IconProps & Readonly<{ filled?: boolean }>) => (
  <LineIcon {...p}><path fill={filled ? "currentColor" : undefined} d="M12 15v5.5M8.5 3.5h7M9.5 3.5v6l-3 3.5v2h11v-2l-3-3.5v-6" /></LineIcon>
);

const RiskIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M12 2 4 5v6c0 5 3.5 8.5 8 11 4.5-2.5 8-6 8-11V5zM12 7v5m0 3v.2" /></LineIcon>
);
const CanceledIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M5.7 5.7l12.6 12.6" /></LineIcon>
);
const PaidIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m2 12 5 5L18 6M12 16l2 2 8-9" /></LineIcon>
);
const SendIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="M3.5 12h17m-6-6 6 6-6 6" /></LineIcon>
);
const TotalIcon = (p: IconProps) => (
  <LineIcon {...p}><path d="m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4" /></LineIcon>
);

/** What each state, amount and step of a vesting schedule is drawn as. */
const SCHEDULE_ICON = {
  firm: ShieldIcon,
  risk: RiskIcon,
  canceled: CanceledIcon,
  paid: PaidIcon,
  next: ClockIcon,
  send: SendIcon,
  pause: PauseIcon,
  play: PlayIcon,
  open: NextIcon,
  ready: CollectIcon,
  total: TotalIcon,
  refund: RefundIcon,
} as const;

export function ScheduleIcon({ name }: Readonly<{ name: keyof typeof SCHEDULE_ICON }>) {
  const Glyph = SCHEDULE_ICON[name];
  return <Glyph size={16} strokeWidth={1.9} />;
}
