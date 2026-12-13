"use client";

import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";
import { useId } from "react";

import { CoinMark } from "../../CoinMark";
import { bondingTier, ringColor } from "./bonding-ring-model";
import styles from "./BondingRing.module.css";

/** The ring's rounded square, 4 px outside the mark: `md` rings a 40 px mark (48 box), `sm` a 32 px one (40 box). */
const RING = {
  md: { box: 48, path: "M24 1H32A15 15 0 0 1 47 16V32A15 15 0 0 1 32 47H16A15 15 0 0 1 1 32V16A15 15 0 0 1 16 1Z" },
  sm: { box: 40, path: "M20 1H26A13 13 0 0 1 39 14V26A13 13 0 0 1 26 39H14A13 13 0 0 1 1 26V14A13 13 0 0 1 14 1Z" },
} as const;
const MARK = { md: 40, sm: 32 } as const;

export type BondingRingCoin = Readonly<{ key: string; iconUrl: string | null; coinType?: string }>;

/**
 * A coin's mark inside its bonding ring. The ring fills with the curve from the top centre,
 * clockwise: pink that deepens as it fills, glowing and shifting from 70 %, gold that shines
 * from 90 % (Jose's graduation step). `done` draws the full quiet ring of a graduated coin;
 * `progress` null with `done` false draws the mark alone. The colour rides on SVG presentation
 * attributes, so the server HTML shows it under the page's CSP.
 */
export function BondingRing({ coin, progress, done = false, size = "md" }: Readonly<{
  coin: BondingRingCoin;
  /** Percent bonded, 0–100. */
  progress: number | null;
  done?: boolean;
  size?: keyof typeof RING;
}>) {
  const gold = useId();
  const ring = RING[size];
  const fill = progress === null ? null : Math.min(100, Math.max(0, progress));
  const tier = fill === null ? null : bondingTier(fill);
  return <span className={styles.ring} data-size={size} data-slot="bonding-ring">
    <CoinMark coin={coin} size={MARK[size]} />
    {done ? <svg aria-hidden="true" className={styles.svg} data-done="" viewBox={`0 0 ${ring.box} ${ring.box}`}>
      <path className={styles.fill} d={ring.path} />
    </svg> : fill !== null && tier !== null ? <svg aria-hidden="true" className={styles.svg} data-tier={tier} viewBox={`0 0 ${ring.box} ${ring.box}`}>
      {tier === 4 ? <defs><linearGradient gradientUnits="userSpaceOnUse" id={gold} x1="0" x2={ring.box} y1="0" y2={ring.box}>
        <stop offset="0" stopColor={artworkColors.goldStart} /><stop offset=".5" stopColor={artworkColors.goldLight} /><stop offset="1" stopColor={artworkColors.goldEnd} />
      </linearGradient></defs> : null}
      <path className={styles.track} d={ring.path} pathLength={100} />
      <path className={styles.fill} d={ring.path} pathLength={100} stroke={tier === 4 ? `url(#${gold})` : ringColor(fill)} strokeDasharray={`${fill} 100`} />
    </svg> : null}
    {fill !== null && !done ? <span className="sr-only">{Math.floor(fill)}% bonded</span> : null}
  </span>;
}
