import type { ReactNode } from "react";

export { SwapIcon } from "../../blast-ui/Icons";

/** The coins sheet's line icons that no other section draws (24px, `currentColor`, decorative). */
function Line({ children, strokeWidth = "1.8" }: Readonly<{ children: ReactNode; strokeWidth?: string }>) {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={strokeWidth} viewBox="0 0 24 24">
      {children}
    </svg>
  );
}

export const KnowCheckIcon = () => (
  <Line strokeWidth="2.6">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Line>
);

export const PinIcon = () => (
  <Line>
    <path d="M12 15.5V21M8.5 4h7M9.5 4v6L6.5 13.5v2h11v-2L14.5 10V4" />
  </Line>
);

/** R3-33's swap (the gate's `I.flip`, `I.gas`, `I.chevDown`, `I.search`). */
export const FlipIcon = () => (
  <Line>
    <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" />
  </Line>
);

export const SearchIcon = () => (
  <Line>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </Line>
);
