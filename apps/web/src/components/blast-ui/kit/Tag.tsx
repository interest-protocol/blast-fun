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
 * The HOT pill with its flickering flame, on a coin the server marks as attracting attention now.
 * Four surfaces, named as
 * `Sparkline` names the same four: the `phone` row (`lr-hot`), the `desktop` row (`lr2-hot`), the
 * desktop grid `card` (`gc-hot`) and a phone card's `image` (`lg-hot`). Every one is hidden from
 * assistive tech, because each sits inside a link whose own name already ends in "hot". The phone
 * row used to be the exception and was read twice over — "HOT" from this pill and "hot" again from
 * the row's hidden label, in the same breath.
 *
 * The rows draw the pill transparent with a pink outline, which reads on the list's flat
 * background. The cards draw it on dark glass instead: a card's pill sits on the coin's own
 * artwork, where an outline over a pale picture disappears. Do not collapse the card forms into
 * `desktop` — the pill would vanish on exactly the coins people look at most.
 */
export function HotTag({ form }: Readonly<{ form: "phone" | "desktop" | "card" | "image" }>) {
  switch (form) {
    case "phone":
      return (
        <span aria-hidden="true" className="lr-hot">
          <Flame size={12} />
          HOT
        </span>
      );
    case "card":
      return (
        <span aria-hidden="true" className="gc-hot">
          <Flame size={12} />
          HOT
        </span>
      );
    case "image":
      return (
        <span aria-hidden="true" className="lg-hot">
          <Flame size={12} />
          HOT
        </span>
      );
    case "desktop":
      return (
        <span aria-hidden="true" className="lr2-hot">
          <Flame />
          HOT
        </span>
      );
  }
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
