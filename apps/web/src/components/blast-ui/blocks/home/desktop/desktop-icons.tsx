import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";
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

/** The rail's Blast mode bolt; kit.css fills it and lights it on hover and focus (`.bm`). */
export function BlastModeBolt({ className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} viewBox="572 461 110 167">
      <defs>
        <filter height="160%" id="bm-inset" width="160%" x="-30%" y="-30%">
          <feComponentTransfer in="SourceAlpha"><feFuncA tableValues="1 0" type="table" /></feComponentTransfer>
          <feGaussianBlur stdDeviation="9" />
          <feOffset dy="12" result="sh" />
          <feFlood floodColor={artworkColors.black} floodOpacity="0.75" />
          <feComposite in2="sh" operator="in" />
          <feComposite in2="SourceAlpha" operator="in" result="in" />
          <feMerge><feMergeNode in="SourceGraphic" /><feMergeNode in="in" /></feMerge>
        </filter>
      </defs>
      <path d="M610.69,619.99C611.46,619.60 612.54,618.58 613.26,617.57C613.94,616.62 616.15,613.63 618.17,610.94C620.18,608.25 622.81,604.65 624.00,602.94C625.19,601.23 628.19,597.12 630.67,593.80C633.14,590.49 636.48,585.99 638.09,583.80C639.69,581.62 643.49,576.46 646.52,572.33C649.55,568.21 652.53,564.16 653.14,563.33C660.00,553.97 668.88,542.02 673.47,535.96C675.58,533.19 674.79,528.88 671.86,527.16C670.44,526.33 670.44,526.33 655.90,526.33C642.39,526.33 641.34,526.29 641.05,525.75C640.75,525.16 640.82,524.72 643.01,514.00C644.65,505.97 644.92,504.64 647.48,491.67C650.81,474.74 650.87,474.34 650.39,472.74C649.11,468.46 643.57,466.82 640.38,469.77C639.55,470.55 633.56,478.73 628.31,486.26C626.56,488.78 623.50,493.08 621.50,495.83C619.51,498.58 616.98,502.11 615.89,503.67C614.80,505.22 613.24,507.40 612.44,508.50C611.63,509.60 609.59,512.46 607.90,514.85C606.21,517.25 603.51,521.07 601.90,523.35C600.28,525.63 597.45,529.68 595.59,532.33C593.74,534.99 590.25,539.94 587.84,543.33C579.24,555.43 578.59,556.47 578.41,558.30C578.22,560.33 579.34,562.54 581.12,563.64C582.21,564.31 582.63,564.33 596.40,564.33C610.21,564.33 610.58,564.35 611.18,565.01C611.71,565.60 611.74,565.88 611.41,567.26C611.21,568.13 610.79,570.11 610.49,571.67C609.76,575.48 608.75,580.25 607.49,585.83C607.24,586.93 606.80,589.03 606.52,590.50C605.40,596.20 604.92,598.58 604.48,600.67C604.23,601.86 603.72,604.33 603.34,606.17C602.96,608.00 602.42,610.55 602.15,611.83C601.49,614.97 601.53,615.93 602.42,617.68C603.83,620.48 607.64,621.54 610.69,619.99Z" />
    </svg>
  );
}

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
