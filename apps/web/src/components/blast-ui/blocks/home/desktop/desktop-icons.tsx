/*
 * The desktop Home board's glyphs that neither the kit (kit/icons.tsx) nor the shared Icons.tsx
 * draws, path for path from the board. Decorative: the control around each carries the name.
 * Move them into the kit once it takes them.
 */
type IconProps = Readonly<{ className?: string }>;

const line = {
  "aria-hidden": true,
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  strokeWidth: "1.8",
  viewBox: "0 0 24 24",
} as const;

/** A keyboard: the account menu's Shortcuts row. */
export function KeyboardIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className}>
      <rect height="12" rx="2" width="20" x="2" y="6" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
    </svg>
  );
}

/** Sound off (the rail's Sound switch while muted); kit/icons.tsx has only Sound on. */
export function SoundOffIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className}>
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      <path d="m16 9 5 5M21 9l-5 5" />
    </svg>
  );
}

/** X (rows, cards and the rail's More menu). */
export function XIcon({ className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} fill="currentColor" viewBox="0 0 24 24">
      <path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.2-8.3L2 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z" />
    </svg>
  );
}

/** Telegram (rows and the dock). */
export function TelegramIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className}>
      <path d="M21 4 3 11l6 2.5M21 4l-3 16-9-6.5M21 4 9 13.5V19l3-3" />
    </svg>
  );
}

/** The rail's More: Docs (a page), and the external-link arrow after it. */
export function DocsIcon({ className }: IconProps) {
  return (
    <svg {...line} className={className}>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M14 3v5h5M9 13h7M9 17h5" />
    </svg>
  );
}

export function ExternalArrow({ className }: IconProps) {
  return (
    <svg {...line} className={className}>
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  );
}
