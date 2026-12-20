/**
 * The design board's line icons, path for path, so a kit piece draws what the
 * board draws. Each is decorative (`aria-hidden`): the control around it
 * carries the name. Size comes from the kit rule of the control holding it
 * (`.k-ib svg`, `.k-btn svg`, `.k-chip>svg`, `.k-field>svg`); `className`
 * is for the kit's own hooks such as `k-ico`. Add icons here, never inline
 * copies in a component.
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

/** Notifications (phone header). */
export function BellIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="1.8">
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />
    </svg>
  );
}

/** Filters (Home's filter button, phone and desktop). */
export function FiltersIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="1.8">
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

/** Tab order (desktop Tabs button; phone filter button on the tab-order sheet). */
export function SortIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="1.8">
      <path d="M8 19V5M8 5 5 8M8 5l3 3M16 5v14M16 19l-3-3M16 19l3-3" />
    </svg>
  );
}

/** Launch (desktop header). */
export function PlusIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="2.2">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** Done (sheet actions, 2.2 stroke); `thin` (1.8) is the success check inside a `k-btn` (`.k-ok`). */
export function CheckIcon({
  className,
  weight = "regular",
}: IconProps & Readonly<{ weight?: "regular" | "thin" }>) {
  return (
    <svg
      {...line}
      className={className}
      strokeWidth={weight === "thin" ? "1.8" : "2.2"}
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

/** List view (desktop view switch). */
export function ListIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="1.8">
      <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
    </svg>
  );
}

/** Grid view (desktop view switch). */
export function GridIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="1.8">
      <rect height="6.5" rx="1.5" width="6.5" x="4" y="4" />
      <rect height="6.5" rx="1.5" width="6.5" x="13.5" y="4" />
      <rect height="6.5" rx="1.5" width="6.5" x="4" y="13.5" />
      <rect height="6.5" rx="1.5" width="6.5" x="13.5" y="13.5" />
    </svg>
  );
}

/** Swap (desktop bottom bar). */
export function SwapIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="1.8">
      <path d="M7 4v14M3 14l4 4 4-4M17 20V6M13 10l4-4 4 4" />
    </svg>
  );
}

/** Sound on (desktop bottom bar). */
export function SoundIcon({ className, size }: IconProps & { size?: number }) {
  return (
    <svg {...line} className={className} width={size} height={size} strokeWidth="1.8">
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  );
}

/** Search (desktop search field). */
export function SearchIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="1.8">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

/** Show more, pointing down (`.k-chd`, sized by kit.css; `More` under a list). */
export function ChevronDownIcon({ className = "k-chd" }: IconProps) {
  return (
    <svg {...line} className={className} strokeWidth="1.8">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** Opens a coin picker: the caret on a coin button and on Select coin (16 px, swap, bridge and wallet). */
export function CoinCaretIcon() {
  return (
    <svg {...line} height="16" strokeWidth="1.8" width="16">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** The flip arrow between the pay and get panels of swap and bridge (18 px). */
export function FlipArrowIcon() {
  return (
    <svg {...line} height="18" strokeWidth="2" width="18">
      <path d="M12 5v14M6 13l6 6 6-6" />
    </svg>
  );
}

/** A coin picker's group heads: Recent (clock), Yours (wallet), Trending (flame), Results (lens). */
export const GROUP_ICON = {
  recent: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  yours: "M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2M3 6v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-3",
  trending: "M12 22c4 0 7-2.8 7-7 0-3.5-2.4-6.2-4.2-8-.4 2.1-1.6 3.4-2.8 3.4C12 7.6 10.6 4.4 8 2c0 4.2-3 6.7-3 11 0 5 3 9 7 9Z",
  results: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-3.5-3.5",
} as const;

/** One coin picker group head's glyph (sized by the head's rule). */
export function GroupIcon({ group }: Readonly<{ group: keyof typeof GROUP_ICON }>) {
  return (
    <svg {...line} strokeWidth="1.8">
      <path d={GROUP_ICON[group]} />
    </svg>
  );
}

/** The wallet before a pay coin's balance (14 px). */
export function WalletIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} height="14" strokeWidth="2" width="14">
      <path d={GROUP_ICON.yours} />
    </svg>
  );
}

/** The padlock, also the Vested concept's glyph (blocks/coin/wallet-concepts.tsx): drawn once, here. */
export const LOCK_SHAPE = <><rect x="4" y="10" width="16" height="11" rx="2.5" /><path d="M7.5 10V7.5a4.5 4.5 0 0 1 9 0V10M12 14.5v2" /></>;

/** Closed padlock for vesting and private profiles. */
export function LockIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} height="20" width="20" strokeWidth="1.8">
      {LOCK_SHAPE}
    </svg>
  );
}

/** A parachute carrying a crate: the Airdrop tool. */
export function AirdropIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} height="20" width="20" strokeWidth="1.8">
      <path d="M3 11a9 8 0 0 1 18 0c-1.5-1.3-3-1.3-4.5 0-1.5-1.3-3-1.3-4.5 0-1.5-1.3-3-1.3-4.5 0-1.5-1.3-3-1.3-4.5 0Z" />
      <path d="m3 11 7 7.5M21 11l-7 7.5M12 11v7.5" />
      <rect x="9.5" y="18.5" width="5" height="3.5" rx="1" />
    </svg>
  );
}

/** The three podium steps, crowned at the centre. */
export function LeaderboardIcon({ size = 20 }: { size?: number }) {
  return (
    <svg aria-hidden="true" fill="none" height={size} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width={size}>
      <path d="M8.5 20.5V10a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v10.5M8.5 12H3.5a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h17a1 1 0 0 0 1-1V15a1 1 0 0 0-1-1h-5" />
      <path d="m9 3 1 3h4l1-3-1.8 1.1L12 2l-1.2 2.1Z" fill="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

/** Symbols shared by the schedule filters, badges, wallet direction and timeline. */
const schedulePaths = {
  firm: "M12 2 4 5v6c0 5 3.5 8.5 8 11 4.5-2.5 8-6 8-11V5z M8.5 11.5l2.5 2.5 4.5-5",
  risk: "M12 2 4 5v6c0 5 3.5 8.5 8 11 4.5-2.5 8-6 8-11V5z M12 7v5m0 3v.2",
  canceled: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M5.7 5.7l12.6 12.6",
  paid: "M2 12l5 5L18 6 M12 16l2 2 8-9",
  next: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2",
  send: "M3 12h17m-6-6 6 6-6 6",
  pause: "M8 5v14M16 5v14",
  play: "M6 4v16l13-8Z",
  open: "m9 6 6 6-6 6",
  ready: "M12 3v12m-5-5 5 5 5-5 M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  total: "M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4",
  refund: "M8 4 3 9l5 5 M4 9h11a5.5 5.5 0 0 1 0 11H9",
} as const;

export function ScheduleIcon({ name }: { name: keyof typeof schedulePaths }) {
  return <svg {...line} height="16" width="16" strokeWidth="1.9"><path d={schedulePaths[name]} /></svg>;
}

export function HistoryIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} height="20" width="20" strokeWidth="1.8">
      <path d="M3 4v5h5M3.5 9a9 9 0 1 1 .6 7.2M12 7v5l3 2" />
    </svg>
  );
}
