/*
 * The board's Bridge panel glyphs, path for path (Main.dc.html, the `ws-*` Bridge tab). Each is
 * decorative; the control or line around it carries the name.
 */
const line = {
  "aria-hidden": true,
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  viewBox: "0 0 24 24",
} as const;

/** Back, in the picker and wallet steps' head (18 px). */
export function BackChevron() {
  return (
    <svg {...line} height="18" strokeWidth="1.8" width="18">
      <path d="m15 6-6 6 6 6" />
    </svg>
  );
}

/** The route's bolt before "Fast" (16 px, filled). */
export function RouteBolt() {
  return (
    <svg aria-hidden="true" fill="currentColor" height="16" viewBox="0 0 24 24" width="16">
      <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
    </svg>
  );
}

/** The clock before the arrival time (14 px). */
export function RouteClock() {
  return (
    <svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24" width="14">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/** The big green check of an arrived bridge (`.k-ok.lg`, 2 stroke). */
export function ArrivedCheck() {
  return (
    <svg {...line} className="k-ok lg" strokeWidth="2">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

/** The out arrow after "View on Mayan" (14 px). */
export function OutArrow() {
  return (
    <svg {...line} height="14" strokeWidth="1.8" width="14">
      <path d="M7 17 17 7M9 7h8v8" />
    </svg>
  );
}

/** The return arrow in the grey ring of a refunded bridge (`.ws-ring.ref`, 20 px). */
export function RefundArrow() {
  return (
    <svg {...line} height="20" strokeWidth="1.8" width="20">
      <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />
    </svg>
  );
}
