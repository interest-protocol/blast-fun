import clsx from "clsx";
import type { ReactNode } from "react";
import { pctText } from "@blast/core/lib/format.ts";
import styles from "./allocation-donut.module.css";

/**
 * What a share is, which fixes its colour on every form and coin page: whoever takes part (buyers,
 * the curve, the holders) is green, the liquidity pool is ink and Blast is pink. Every other
 * recipient takes the next of `OTHER_SHADES` (Jose, 2026-12-17: greys were too close).
 */
export type AllocationTone = "public" | "pool" | "blast" | "other";

/** In an order where two that touch stay apart for a colour-blind trader too: violet beside blue does not. */
const OTHER_SHADES = ["purple", "orange", "blue", "lime", "slate", "teal"] as const;

export type AllocationPortion = Readonly<{
  key: string;
  /** Said in the ring's middle when it is the largest, so it is short: "Buyers", "Pool". */
  name: string;
  /** The legend's words; the name without them. */
  label?: ReactNode;
  /** The share in basis points. */
  bps: number;
  tone: AllocationTone;
  /** The legend's figure; the share without it. */
  value?: ReactNode;
}>;

const WHOLE = 10_000;
/** The space between two arcs, and the least of an arc that still shows. */
const GAP = 80;
const LEAST_ARC = 40;

/** A share's colour. `other` is the recipient's place among the recipients, so its colour stays as shares change. */
const shadeOf = (tone: AllocationTone, other: number): string => (tone === "other" ? OTHER_SHADES[other % OTHER_SHADES.length]! : tone);

/** Every share with its colour and its arc. Shares over 100% together shrink to fit; under 100% the rest stays empty. */
function drawn(portions: readonly AllocationPortion[]) {
  const shares = portions.map(({ bps }) => (Number.isFinite(bps) ? Math.max(bps, 0) : 0));
  const scale = WHOLE / Math.max(WHOLE, shares.reduce((sum, share) => sum + share, 0));
  let start = 0;
  let others = 0;
  return portions.map((portion, index) => {
    const share = shares[index]! * scale;
    const arc = { ...portion, share, start, shade: shadeOf(portion.tone, others), length: share === WHOLE ? WHOLE : Math.max(share - GAP, LEAST_ARC) };
    start += share;
    if (portion.tone === "other") others += 1;
    return arc;
  });
}

/** The colour of one share, beside its name or its field. */
export function AllocationDot({ tone, other = 0 }: Readonly<{ tone: AllocationTone; other?: number }>) {
  return <span aria-hidden="true" className={clsx(styles.dot, styles.share)} data-shade={shadeOf(tone, other)} />;
}

/**
 * How something is split, as a ring with its largest share in the middle: a coin's supply, a raise or
 * its fees, on a coin's page, in a form as it is typed and on its review. Beside it stands what each
 * colour is, a part at zero too, so no line comes or goes while a creator types; or the shares' own
 * fields, each with its `AllocationDot`.
 */
export function AllocationDonut({ portions, label, note, children }: Readonly<{
  portions: readonly AllocationPortion[];
  /** Names the legend for assistive technology. */
  label: string;
  /** One line under the ring. */
  note?: ReactNode;
  children?: ReactNode;
}>) {
  const parts = drawn(portions);
  const arcs = parts.filter(({ share }) => share > 0);
  const largest = arcs.reduce<(typeof arcs)[number] | undefined>((most, arc) => (most && most.share >= arc.share ? most : arc), undefined);
  return <div className={styles.split}>
    <div className={styles.body} data-fields={children ? "" : undefined}>
      <div className={styles.picture}>
        <div aria-hidden="true" className={styles.ring}>
          <svg fill="none" strokeWidth="14" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="52" />
            {arcs.map(({ key, length, shade, start }) => <circle className={styles.share} cx="60" cy="60" data-shade={shade} key={key} pathLength={WHOLE} r="52"
              strokeDasharray={`${length} ${WHOLE}`} strokeDashoffset={-start} transform="rotate(-90 60 60)" />)}
          </svg>
          <span className={styles.largest}><strong>{pctText(largest?.bps ?? 0)}</strong>{largest ? <span>{largest.name}</span> : null}</span>
        </div>
        {note}
      </div>
      {children ? <div className={styles.fields}>{children}</div> : <dl aria-label={label} className={styles.legend}>
        {parts.map(({ bps, key, label: words, name, shade, value }) => <div key={key}>
          <dt><span aria-hidden="true" className={clsx(styles.dot, styles.share)} data-shade={shade} />{words ?? name}</dt>
          <dd>{value ?? pctText(bps)}</dd>
        </div>)}
      </dl>}
    </div>
  </div>;
}
