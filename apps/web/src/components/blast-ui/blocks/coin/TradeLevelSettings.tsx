"use client";

import { Switch } from "../../kit/Switch.tsx";
import { SkeletonBox } from "../../Skeleton.tsx";
import styles from "./TradeLevelSettings.module.css";

type Average = Readonly<{ side: "buy" | "sell"; count: number; label: string }>;
type Summary = Readonly<{ sample: number; levels: readonly Average[] }>;

/** Optional buy and sell averages in the coin chart's range menu or phone sheet. */
export function TradeLevelSettings({ on, toggle, result, pending }: Readonly<{
  on: boolean; toggle: (value: boolean) => void; result: Summary | null; pending: boolean;
}>) {
  return <div className={styles.tradeLevels}>
    <div><strong>Large trades</strong><Switch aria-label="Large trades" checked={on} onCheckedChange={toggle} /></div>
    <span>Top 10% per side · Min. 2</span>
    {on && <div className={styles.summary} role="status">
      <LevelSummary result={result} pending={pending} />
    </div>}
  </div>;
}

function LevelSummary({ result, pending }: Readonly<{ result: Summary | null; pending: boolean }>) {
  if (pending) return <SkeletonBox className={styles.levelLoading} />;
  if (!result) return <span>Trade averages unavailable</span>;
  if (!result.levels.length) return <span>Waiting for more trades</span>;
  return <>
    {result.levels.map(level => <div key={level.side}>
      <span>Avg of {level.count} {level.side}s</span><strong>{level.label}</strong>
    </div>)}
    <span>Last {result.sample} trades</span>
  </>;
}
