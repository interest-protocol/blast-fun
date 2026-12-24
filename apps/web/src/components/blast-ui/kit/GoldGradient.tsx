"use client";

import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";
import { useGoldRingShown } from "./gold-ring.ts";

/**
 * The gold of a tier-4 bonding ring. Its shine repaints the page on every frame, so it runs only
 * while a gold ring is on screen (`data-shining`, coin-motion.css).
 */
export function GoldGradient() {
  const shining = useGoldRingShown();
  return (
    <linearGradient data-shining={shining || undefined} gradientUnits="userSpaceOnUse" id="lr-gold" x1="0" x2="40" y1="0" y2="40">
      <stop offset="0" stopColor={artworkColors.goldStart} />
      <stop offset=".5" stopColor={artworkColors.goldLight} />
      <stop offset="1" stopColor={artworkColors.goldEnd} />
    </linearGradient>
  );
}
