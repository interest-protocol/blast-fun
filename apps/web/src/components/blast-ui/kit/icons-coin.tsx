import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";
import styles from "./icons-coin.module.css";

export { PAY_COIN_ICON, type PayCoin } from "../coin-brand.ts";

/**
 * The board's shared gradients, drawn once per screen: the gold of a tier-4 bonding ring
 * (`url(#lr-gold)`, its stops animated by kit.css), the muted sparkline fill (`url(#k-sf)`)
 * and the up and down sparkline fills (`url(#hm-sf-up)`, `url(#hm-sf-dn)`).
 *
 * kit.css paints rings and sparklines with these ids, so the screen root renders this once
 * inside `[data-blast-ui]` (two copies would repeat the ids). The light board repaints the
 * sparkline stops through the `th-stop-color-*` classes.
 */
export function KitDefs() {
  return (
    <svg aria-hidden="true" className={styles.defs} height="0" width="0">
      <defs>
        <linearGradient gradientUnits="userSpaceOnUse" id="lr-gold" x1="0" x2="40" y1="0" y2="40">
          <stop offset="0" stopColor={artworkColors.goldStart} />
          <stop offset=".5" stopColor={artworkColors.goldLight} />
          <stop offset="1" stopColor={artworkColors.goldEnd} />
        </linearGradient>
        <linearGradient id="k-sf" x1="0" x2="0" y1="0" y2="1">
          <stop className="th-stop-color-muted" offset="0" stopColor={artworkColors.muted} stopOpacity="0.24" />
          <stop className="th-stop-color-muted" offset="1" stopColor={artworkColors.muted} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="hm-sf-up" x1="0" x2="0" y1="0" y2="1">
          <stop className="th-stop-color-up" offset="0" stopColor={artworkColors.gain} stopOpacity="0.22" />
          <stop className="th-stop-color-up" offset="1" stopColor={artworkColors.gain} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="hm-sf-dn" x1="0" x2="0" y1="0" y2="1">
          <stop className="th-stop-color-down" offset="0" stopColor={artworkColors.loss} stopOpacity="0.22" />
          <stop className="th-stop-color-down" offset="1" stopColor={artworkColors.loss} stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/**
 * The verified check badge: a filled circle with the check cut out, in a 24 box. The kit's `k-vb`
 * mask (from the Home V2 boards) draws this same path; Tag.test.tsx keeps the two in step.
 */
export { VERIFIED_CHECK_PATH } from "./verified-check.ts";

/** The board's bolt path (the quick buy ⚡; never the Blast coin mark, which is the helmet), in a 24 box filled with the text colour. */
export const BOLT_PATH = "M13.2 2 4.6 13.4h6.1L9.8 22l8.6-11.4h-6.1z";

/**
 * The board's three-tone flame (`svg.hf`) on a HOT pill: the outer shape in the pill's colour,
 * then an orange middle and a pale core. The phone pill sizes it with attributes, the desktop
 * pill with kit.css.
 */
export function Flame({ size }: Readonly<{ size?: number }>) {
  return (
    <svg aria-hidden="true" className="hf" height={size} viewBox="0 0 24 24" width={size}>
      <path className="hf-o" d="M12 2c.6 3.2-1.2 5-2.8 6.8C7.7 10.5 6 12.4 6 15.4A6 6 0 0 0 18 15.4c0-2-.8-3.6-1.8-4.9.1 1.5-.5 2.8-1.6 3.3.5-3.8-.8-7.4-2.6-11.8Z" fill="currentColor" />
      <path className="hf-m" d="M12 9.5c.3 1.8-.7 2.8-1.6 3.8-.8.9-1.4 1.8-1.4 3.2a3 3 0 0 0 6 0c0-1.3-.5-2.3-1.1-3.1 0 .8-.3 1.4-.8 1.7.2-2-.4-3.8-1.1-5.6Z" fill={artworkColors.flame} />
      <path className="hf-c" d="M12 14.2c-.9 1-1.6 1.7-1.6 2.7a1.6 1.6 0 0 0 3.2 0c0-1-.7-1.7-1.6-2.7Z" fill={artworkColors.flameCore} />
    </svg>
  );
}
