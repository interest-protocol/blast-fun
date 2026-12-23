"use client";

import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import styles from "./bonding-coin.module.css";

const UNITS = [[365 * 86_400_000, "year"], [30 * 86_400_000, "month"], [86_400_000, "day"], [3_600_000, "hour"], [60_000, "minute"]] as const;

/**
 * "Launched 26 days ago" beside the date: the first line of a coin's Supply tab, on curve coins and
 * graduated presales alike. `now` is the page's minute clock; null before it starts shows the date alone.
 */
export function CoinAge({ at, now }: Readonly<{ at: number | bigint | string; now: number | null }>) {
  const age = now === null ? null : Math.max(0, now - Number(at));
  const scale = age === null ? undefined : UNITS.find(([ms]) => age >= ms);
  const count = scale && age !== null ? Math.floor(age / scale[0]) : 0;
  const since = scale ? count + " " + scale[1] + (count === 1 ? "" : "s") + " ago" : "just now";
  return <div className={styles.coinAge}>
    <span>Launched{age === null ? "" : " " + since}</span>
    <DateStamp at={at} label="creation date" />
  </div>;
}
