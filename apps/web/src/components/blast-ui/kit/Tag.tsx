import clsx from "clsx";
import Link from "next/link";
import type { ComponentPropsWithRef, HTMLAttributes, ReactNode } from "react";

import { AlertCircleIcon, HelmetMark } from "../Icons.tsx";
import { HoverTip } from "./HoverTip.tsx";
// Read from the sheet, not HoverTip.tsx: a server render sees that client module's exports as references.
import hoverTipStyles from "./HoverTip.module.css";
import { Flame, VERIFIED_CHECK_PATH } from "./icons-coin.tsx";
import tagStyles from "./Tag.module.css";

/** What the Blast helmet and the verified check say on desktop hover. */
export const BLAST_TAG_TIP = "Launched on Blast";
export const VERIFIED_MARK_LABEL = "Verified";
/**
 * What the HOT pill says on desktop hover: the meaning, then the rule in one quieter line. The
 * figures are the server's `HOT_GATE` and `HOT_WINDOW_MS` (`heat.ts`); `Tag.test.ts` keeps them equal.
 */
export const HOT_TAG_TIP = "Trading fast right now";
export const HOT_TAG_HINT = "3+ wallets bought and $330+ traded in the last 5 minutes, twice its usual pace.";

/**
 * Where a name mark with a tip sits: `href` is its row's coin. The mark rises above the row's
 * stretched link to answer hover, so in a row it is itself a link to the same coin: a press, a
 * middle click or "Open in new tab" on it does what it does on the row. Keyboard focus opens the
 * tip, and Enter follows the link. Without a row (a post's author), it is a plain image.
 */
type MarkTip = Readonly<{ tip?: boolean; href?: string }>;

/**
 * The mark itself: a link to its row's coin, or a plain image. Its words are its accessible name.
 * `HoverTip` renders it as the tip's trigger, so the trigger's handlers and ref (a prop in React 19)
 * arrive in `trigger` and must reach the element, or the tip never opens.
 */
function MarkFace({ label, className, href, children, ...trigger }: Readonly<{ label: string; className: string; href?: string; children: ReactNode }> & Omit<HTMLAttributes<HTMLElement>, "children" | "className">) {
  return href ? (
    <Link {...trigger} aria-label={label} className={className} href={href} prefetch={false}>{children}</Link>
  ) : (
    <span {...trigger} aria-label={label} className={className} role="img">{children}</span>
  );
}

/**
 * The board's small pill (`k-tag`), 22 px tall: `default` is neutral, `live` is pink for
 * something happening now. An icon placed first sits at 13 px. `title` is a pointer's hover words;
 * say the same in the tag's own text (visible or `vh`) so touch and screen readers get it too.
 */
export function Tag({ variant = "default", title, children }: Readonly<{ variant?: "default" | "live"; title?: string; children: ReactNode }>) {
  return <span className={variant === "live" ? "k-tag live" : "k-tag"} title={title}>{children}</span>;
}

/**
 * A `Tag` that opens an explanation: a popover trigger's `render`. `caution` is amber, for what a
 * figure leaves out. Its words are its accessible name; on phones the tap area grows to 44 px tall.
 */
export function TagButton({ variant, className, type = "button", ...props }: Readonly<{ variant?: "caution" }> & ComponentPropsWithRef<"button">) {
  return <button {...props} type={type} className={clsx("k-tag", tagStyles.button, variant && tagStyles[variant], className)} />;
}

/**
 * The Trending table's icon-only mark on a coin launched on Blast: the pink helmet in the pink tag
 * square (`k-tag live tr-bolt`; the class keeps the board's name). The bolt means buy only, so it
 * never marks a Blast coin (Jose, 2026-12-09). `tip` (desktop) says so on hover; see `MarkTip`.
 */
export function BlastTag({ tip = false, href }: MarkTip) {
  if (!tip) {
    return <span aria-label={BLAST_TAG_TIP} className="k-tag live tr-bolt" role="img"><HelmetMark /></span>;
  }
  return (
    <HoverTip say={BLAST_TAG_TIP}>
      <MarkFace className={clsx("k-tag live tr-bolt", hoverTipStyles.trigger)} href={href} label={BLAST_TAG_TIP}><HelmetMark /></MarkFace>
    </HoverTip>
  );
}

/**
 * The HOT pill with its flickering flame, on a coin the server marks as attracting attention now.
 * Four surfaces, named as
 * `Sparkline` names the same four: the `phone` row (`lr-hot`), the `desktop` row (`lr2-hot`), the
 * desktop grid `card` (`gc-hot`) and a phone card's `image` (`lg-hot`). Without a tip every one is
 * hidden from assistive tech, because each sits inside a link whose own name already ends in "hot". The phone
 * row used to be the exception and was read twice over — "HOT" from this pill and "hot" again from
 * the row's hidden label, in the same breath.
 *
 * The rows draw the pill transparent with a pink outline, which reads on the list's flat
 * background. The cards draw it on dark glass instead: a card's pill sits on the coin's own
 * artwork, where an outline over a pale picture disappears. Do not collapse the card forms into
 * `desktop` — the pill would vanish on exactly the coins people look at most.
 *
 * `tip` (the desktop forms) explains the flame on hover and focus, as the Blast and verified marks
 * do; see `MarkTip`. The pill then becomes the row's link, named by the tip's words.
 */
export function HotTag({ form, tip = false, href }: MarkTip & Readonly<{ form: "phone" | "desktop" | "card" | "image" }>) {
  if (tip && (form === "desktop" || form === "card")) {
    return (
      <HoverTip hint={HOT_TAG_HINT} say={HOT_TAG_TIP}>
        <MarkFace className={clsx(form === "card" ? "gc-hot" : "lr2-hot", hoverTipStyles.trigger)} href={href} label={`Hot, ${HOT_TAG_TIP.toLowerCase()}`}>
          <Flame size={form === "card" ? 12 : undefined} />
          HOT
        </MarkFace>
      </HoverTip>
    );
  }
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
 * The amber mark on a figure that says more than there is: a market cap with almost no money behind it. In a column of
 * figures it hangs in front of its own (which is `position: relative`), so the column never moves; `inline` puts it after
 * a figure that starts its line. With `href` (desktop) hover and keyboard focus say why (see `MarkTip`); without, it is a
 * picture, and the row's own label says why.
 */
export function CautionMark({ say, href, inline = false }: Readonly<{ say: string; href?: string; inline?: boolean }>) {
  const className = inline ? tagStyles.after : tagStyles.before;
  if (!href) return <span aria-hidden="true" className={className}><AlertCircleIcon size={12} strokeWidth={2.25} /></span>;
  return (
    <span className={className}>
      <HoverTip say={say}>
        <MarkFace className={hoverTipStyles.trigger} href={href} label={say}><AlertCircleIcon size={12} strokeWidth={2.25} /></MarkFace>
      </HoverTip>
    </span>
  );
}

/**
 * The pink check badge of a coin its team verified with Blast (`k-vb`), its shape a mask in kit.css:
 * `default` 12, `s` 11, `l` 16, square. The mask is a circle, and `center/contain` fits it to the
 * shorter side, so a box wider than it is tall renders the same circle with dead width beside it:
 * that dead width is what made the dark plate behind the mark on a coin's artwork read as a capsule.
 * Inside a `k-btn`, `.k-btn svg` (0,2,1) outranks the base rule and sizes the mark `--ic` instead, so
 * a mark in a button states its size: `l` is (0,3,0) and wins back at the same 16 px. `labelled` (the default) announces it; turn it
 * off where the surrounding text already says so, as on the grid cards. `tip` (desktop) shows the
 * label on hover (see `MarkTip`); an unlabelled mark stays silent and carries none.
 */
export function VerifiedMark({ community = false, size = "default", labelled = true, tip = false, href }: MarkTip & Readonly<{ community?: boolean; size?: "default" | "s" | "l"; labelled?: boolean }>) {
  const label = community ? "Verified community" : VERIFIED_MARK_LABEL;
  const className = size === "default" ? "k-vb" : `k-vb ${size}`;
  if (labelled && tip) {
    // The kit draws the check mask. Keyboard focus shows the same SVG without clipping the outline.
    return (
      <HoverTip say={label}>
        <MarkFace className={clsx(className, hoverTipStyles.trigger)} href={href} label={label}><CheckShape /></MarkFace>
      </HoverTip>
    );
  }
  return labelled ? (
    <svg aria-label={label} className={className} role="img" viewBox="0 0 24 24">
      <path d={VERIFIED_CHECK_PATH} fillRule="evenodd" />
    </svg>
  ) : (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="11" />
    </svg>
  );
}

function CheckShape() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d={VERIFIED_CHECK_PATH} fillRule="evenodd" />
    </svg>
  );
}
