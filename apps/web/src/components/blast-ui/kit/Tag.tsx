import type { ReactNode } from "react";

import { BOLT_PATH, Flame } from "./icons-coin.tsx";

/**
 * The board's small pill (`k-tag`), 22 px tall: `default` is neutral, `live` is pink for
 * something happening now. An icon placed first sits at 13 px.
 */
export function Tag({ variant = "default", children }: Readonly<{ variant?: "default" | "live"; children: ReactNode }>) {
  return <span className={variant === "live" ? "k-tag live" : "k-tag"}>{children}</span>;
}

/** The Trending table's icon-only pink bolt (`k-tag live tr-bolt`) on a coin launched on Blast. */
export function BlastTag() {
  return (
    <span aria-label="Blast coin" className="k-tag live tr-bolt" role="img">
      <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
        <path d={BOLT_PATH} />
      </svg>
    </span>
  );
}

/**
 * The HOT pill with its flickering flame, on a coin the server says has attention right now
 * (`home/heat.ts`: separate buyers, dollars and trades in the last five minutes, at a pace past
 * the coin's own hour). It is not a rank, so a list can show no flame, one, or every row:
 * `phone` (`lr-hot`, read out as "HOT") or `desktop` (`lr2-hot`, hidden from assistive tech
 * because the row's link already says "hot").
 */
export function HotTag({ form }: Readonly<{ form: "phone" | "desktop" }>) {
  return form === "phone" ? (
    <span className="lr-hot">
      <Flame size={12} />
      HOT
    </span>
  ) : (
    <span aria-hidden="true" className="lr2-hot">
      <Flame />
      HOT
    </span>
  );
}

/**
 * The pink mark of a coin its team verified with Blast (`k-vb`), its shape a mask in kit.css:
 * `default` 18 x 12, `s` 16 x 11, `l` 24 x 16. `labelled` (the default) announces it; turn it
 * off where the surrounding text already says so, as on the grid cards.
 */
export function VerifiedMark({ size = "default", labelled = true }: Readonly<{ size?: "default" | "s" | "l"; labelled?: boolean }>) {
  const className = size === "default" ? "k-vb" : `k-vb ${size}`;
  return labelled ? (
    <svg aria-label="Team verified by Blast" className={className} role="img" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="11" />
      <path d="m7.4 12.3 3 3 6.2-6.3" />
    </svg>
  ) : (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="11" />
    </svg>
  );
}
