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
const LEAST_PLACE = LEAST_ARC + GAP;
/**
 * A browser draws a circle as four quarters. A dash that starts or ends exactly where two of them meet leaves a sliver
 * of the next one, which shows as a notch. So the circle is turned by half a basis point, where no share starts or ends,
 * and the arcs are moved back by as much.
 */
const TURN = 0.5;

/** A share's colour. `other` is the recipient's place among the recipients, so its colour stays as shares change. */
const shadeOf = (tone: AllocationTone, other: number): string => (tone === "other" ? OTHER_SHADES[other % OTHER_SHADES.length]! : tone);

const sum = (sizes: readonly number[]) => sizes.reduce((total, size) => total + size, 0);

/**
 * The room each share takes on the ring: its own size, or for a tiny one the least that shows, which the
 * large ones give up. Over 100% together they shrink to fit; under 100% the rest stays empty.
 */
function places(shares: readonly number[]): readonly number[] {
  const scale = WHOLE / Math.max(WHOLE, sum(shares));
  const sizes = shares.map((share) => (share > 0 ? Math.max(share * scale, LEAST_PLACE) : 0));
  const large = sum(sizes.filter((size) => size > LEAST_PLACE));
  const kept = 1 - Math.max(0, sum(sizes) - WHOLE) / Math.max(large, 1);
  return sizes.map((size) => (size > LEAST_PLACE ? size * kept : size));
}

/** Every share with its colour and its arc. */
function drawn(portions: readonly AllocationPortion[]) {
  const shares = portions.map(({ bps }) => (Number.isFinite(bps) ? Math.max(bps, 0) : 0));
  const sizes = places(shares);
  let start = 0;
  let others = 0;
  return portions.map((portion, index) => {
    const size = sizes[index]!;
    const arc = { ...portion, share: shares[index]!, start, shade: shadeOf(portion.tone, others), length: size === WHOLE ? WHOLE : Math.max(size - GAP, LEAST_ARC) };
    start += size;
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
 * fields, each with its `AllocationDot`. `settled`: nothing is typed any more, so a part at zero has no
 * line, and the others keep the colour they had in the form.
 */
export function AllocationDonut({ portions, label, note, settled = false, children }: Readonly<{
  portions: readonly AllocationPortion[];
  /** Names the legend for assistive technology. */
  label: string;
  /** One line under the ring. */
  note?: ReactNode;
  settled?: boolean;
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
              strokeDasharray={`${length} ${WHOLE}`} strokeDashoffset={-(start + TURN)} transform={`rotate(${-90 - (TURN * 360) / WHOLE} 60 60)`} />)}
          </svg>
          <span className={styles.largest}><strong>{pctText(largest?.bps ?? 0)}</strong>{largest ? <span>{largest.name}</span> : null}</span>
        </div>
        {note}
      </div>
      {children ? <div className={styles.fields}>{children}</div> : <dl aria-label={label} className={styles.legend}>
        {(settled ? arcs : parts).map(({ bps, key, label: words, name, shade, value }) => <div key={key}>
          <dt><span aria-hidden="true" className={clsx(styles.dot, styles.share)} data-shade={shade} />{words ?? name}</dt>
          <dd>{value ?? pctText(bps)}</dd>
        </div>)}
      </dl>}
    </div>
  </div>;
}
