"use client";

import clsx from "clsx";

import { FollowingIcon } from "../../Icons.tsx";
import { Chip } from "../../kit/Chip.tsx";
import styles from "./FollowingChip.module.css";

export type FollowingChipProps = Readonly<{
  /** Trending shows only the coins the traders you follow bought. */
  on: boolean;
  /** Signed in: turns the filter on or off. Signed out: opens sign-in. */
  onPress: () => void;
  /** Signed out: the chip stays off and its name says pressing it signs in. */
  signedOut?: boolean;
  /** The phone's Trending bar: as tall as the 1h/24h switch beside it (the touch area stays 44 px). */
  compact?: boolean;
}>;

/** Trending's Following filter: an on/off chip beside the timeframe, on both boards. */
export function FollowingChip({ on, onPress, signedOut = false, compact = false }: FollowingChipProps) {
  return (
    <Chip
      aria-label={signedOut ? "Following, sign in first" : undefined}
      className={clsx(styles.chip, compact && styles.compact)}
      onClick={onPress}
      pressed={signedOut ? false : on}
    >
      <FollowingIcon />
      Following
    </Chip>
  );
}
