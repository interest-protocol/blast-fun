import clsx from "clsx";
import type { ReactNode } from "react";

import styles from "./StageIcon.module.css";

/** A Home stage: New (a lit bomb), Bonding (a flame) and Graduated (a rocket). */
export type StageIconStage = "new" | "graduating" | "graduated";

/**
 * Each stage carries the lightning bolt from the Blast helmet as a cutout, and each one loops:
 * the bomb's spark fizzes and throws embers while the bomb ticks twice; the flame flickers, flares
 * once a beat and sheds sparks; the rocket rides its heading, its plume flutters, air streams past
 * and it fires a boost. The loops share a 2.4 s beat with the moments staggered, so the three lanes
 * never fire together. Only transforms and opacity move, inside the icon's own box, so nothing
 * beside it shifts; reduced motion holds the plain mark.
 */
const STAGE_ART = {
  new: (
    <>
      <path className={styles.fuse} d="M9.5 6.8C9.9 .1 15.4 6.7 18.4 4.6" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.1" />
      <path className={styles.spark} d="M19.5 0l1.1 3.1 3.3-.9-2.1 2.7 2.1 2.7-3.3-.9-1.1 3.2-1.1-3.2-3.2.9 2.1-2.7-2.1-2.7 3.2.9Z" />
      <circle className={styles.bombEmber} cx="19.6" cy="4.85" r="1.1" />
      <circle className={styles.bombEmber} cx="19.6" cy="4.85" r="1" />
      <circle className={styles.bombEmber} cx="19.6" cy="4.85" r=".95" />
      <path className={styles.bomb} d="M9.5 6.4a8.6 8.6 0 1 0 0 17.2 8.6 8.6 0 1 0 0-17.2ZM12 8.7l-7.3 7.5h3.8l-1.4 5.2 7.2-7.7h-3.6Z" />
    </>
  ),
  graduating: (
    <>
      <g className={styles.flare}>
        <path className={styles.flame} d="M10.3.5c4.4 2.1 7 5.6 6.6 10 1.5-.9 2.3-2.3 2.6-3.5 5.6 9.2-.3 16.3-7.5 16.3C3.9 23.3.1 16.2 4.5 8q.4 2.3 2.3 3.6C6.5 7.3 11 5.7 10.3.5ZM14.1 8.4l-6.6 7.3H11l-1.3 5.7 6.9-7.9H13Z" />
      </g>
      <circle className={styles.flameEmber} cx="19.2" cy="6.2" r="1.05" />
      <circle className={styles.flameEmber} cx="10.6" cy="1.4" r="1" />
      <circle className={styles.flameEmber} cx="5" cy="7.4" r=".9" />
    </>
  ),
  graduated: (
    <>
      <path className={styles.streak} d="M3.6 9.4 1.2 11.8" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.3" />
      <path className={styles.streak} d="M14.6 20.4 12.2 22.8" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.3" />
      <path className={styles.streak} d="M10.2 20.2 7.6 22.8" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.1" />
      <g className={styles.ship}>
        <g className={styles.boost}>
          <path className={styles.plume} d="M5.6 16.8q-3 .2-4.6 6.2 6-1.6 6.2-4.6Z" />
        </g>
        <path d="M7 10C10 4.6 15.6 1.3 22.8 1.2 22.7 8.4 19.4 14 14 17l-1.1 3.6-4 2.5.4-5.5-2.9-2.9-5.5.4 2.5-4ZM17.8 5l-7.6 5.3 3.4.4-2.8 4.5 8-6-3.4-.3Z" />
      </g>
    </>
  ),
} satisfies Record<StageIconStage, ReactNode>;

/** The stage's looping mark, decoration beside the stage's name: hidden from assistive tech. */
export function StageIcon({ stage, size = 19, className }: Readonly<{ stage: StageIconStage; size?: number; className?: string }>) {
  return (
    <svg aria-hidden="true" className={clsx(styles.icon, className)} data-stage-icon={stage} fill="currentColor" fillRule="evenodd" height={size} viewBox="0 0 24 24" width={size}>
      {STAGE_ART[stage]}
    </svg>
  );
}
