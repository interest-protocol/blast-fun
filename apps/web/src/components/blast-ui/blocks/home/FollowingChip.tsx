"use client";


import { FollowingIcon } from "../../Icons.tsx";
import { Chip } from "../../kit/Chip.tsx";
import styles from "./FollowingChip.module.css";

export type FollowingChipProps = Readonly<{
  /** Trending shows only the coins you follow and the coins people you follow bought. */
  on: boolean;
  /** Signed in: turns the filter on or off. Signed out: opens sign-in. */
  onPress: () => void;
  /** Signed out: the chip stays off and its name says pressing it signs in. */
  signedOut?: boolean;
}>;

/** Trending's Following filter: an on/off chip beside the timeframe, on both boards. */
export function FollowingChip({
  on,
  onPress,
  signedOut = false,
  iconOnly = false,
}: FollowingChipProps & Readonly<{ iconOnly?: boolean }>) {
  return (
    <Chip
      aria-label={signedOut ? "Following, sign in first" : "Following"}
      className={styles.chip}
      onClick={onPress}
      pressed={signedOut ? false : on}
    >
      <FollowingIcon />
      {!iconOnly && "Following"}
    </Chip>
  );
}
