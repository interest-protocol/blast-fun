/**
 * The board's line icons for overlays (popovers, menus, sheets, dialogs,
 * toasts), path for path. Decorative: the control around each one carries the
 * name. Close and Back carry the board's own 18 px size, since `.k-x` and
 * `.rf-x` do not size their glyph; menu rows size theirs (`.mm-i>svg`).
 */
type IconProps = Readonly<{ className?: string }>;

/** `regular` is the desktop close (`.k-x`, 1.8); `bold` the phone sheet's (`.rf-x`, 2.2). */
type Weight = Readonly<{ weight?: "regular" | "bold" }>;

const line = { "aria-hidden": true, fill: "none", stroke: "currentColor", strokeLinecap: "round", viewBox: "0 0 24 24" } as const;
const stroke = (weight: Weight["weight"]) => (weight === "bold" ? "2.2" : "1.8");

/** Close (`.k-x`, `.rf-x`). */
export function CloseIcon({ className, weight }: IconProps & Weight) {
  return (
    <svg {...line} className={className} height="18" strokeWidth={stroke(weight)} width="18">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/** Back (`.k-x.sw-back`, `.rf-x` on a nested sheet). */
export function BackIcon({ className, weight }: IconProps & Weight) {
  return (
    <svg {...line} className={className} height="18" strokeLinejoin="round" strokeWidth={stroke(weight)} width="18">
      <path d="m15 6-6 6 6 6" />
    </svg>
  );
}

/** Account menu: Profile (also the account button's glyph). */
export function ProfileIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="1.8">
      <circle cx="12" cy="9" r="3.5" />
      <path d="M5.5 19.5a6.5 6.5 0 0 1 13 0" />
    </svg>
  );
}

/** Account menu: History. */
export function HistoryIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="1.8">
      <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
      <path d="M3.5 4.5V9H8" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

/** Account menu: Invites. */
export function InvitesIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="1.8">
      <circle cx="10" cy="8.5" r="3.5" />
      <path d="M3.5 19.5a6.5 6.5 0 0 1 13 0" />
      <path d="M19 8v6M16 11h6" />
    </svg>
  );
}

/** Account menu: Vesting. */
export function VestingIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="1.8">
      <rect height="10" rx="2.5" width="16" x="4" y="10.5" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/** Account menu: Settings. */
export function SettingsIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="1.8">
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  );
}

/** Account menu and rail: Feedback. */
export function FeedbackIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="1.8">
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="m13.5 6.5 4 4" />
    </svg>
  );
}

/** Account menu: Log out. */
export function LogOutIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="1.8">
      <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
      <path d="M10 16l-4-4 4-4M6 12h10" />
    </svg>
  );
}

/** Toast: done (`svg.ok`), e.g. a buy that landed. */
export function CheckIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="2.2">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Toast: a reminder is set (the phone's "We'll tell you when … opens"). */
export function BellIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="2.2">
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />
    </svg>
  );
}

/** Toast: failed (`svg.err`). Ours: the board styles `.err` but draws no failed toast. */
export function AlertIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className} strokeLinejoin="round" strokeWidth="2.2">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v4.5M12 16h.01" />
    </svg>
  );
}
