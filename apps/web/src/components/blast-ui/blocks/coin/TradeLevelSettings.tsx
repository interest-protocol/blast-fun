"use client";

import { Switch } from "../../kit/Switch.tsx";
import { SkeletonBox } from "../../Skeleton.tsx";
import styles from "./TradeLevelSettings.module.css";

type Average = Readonly<{ side: "buy" | "sell"; count: number; label: string }>;
type Summary = Readonly<{ sample: number; levels: readonly Average[] }>;
type Toggle = Readonly<{ on: boolean; toggle: (value: boolean) => void }>;
type Group = Toggle & Readonly<{ wallets?: number; levels: readonly Average[] }>;
type Groups = Readonly<{ smart: Group; top: Group; marks: Toggle; loading: boolean; profitable?: number }>;

function Choice({ title, hint, setting, count }: { title: string; hint: string; setting: Toggle; count?: number }) {
  return <div className={styles.choice}>
    <div><strong>{title}{setting.on && !!count && <span className={styles.tally}> · {count} {count === 1 ? "wallet" : "wallets"}</span>}</strong><span>{hint}</span></div>
    <Switch aria-label={title} checked={setting.on} onCheckedChange={setting.toggle} />
  </div>;
}

function SummaryRow({ levels, loading, ready }: { levels: readonly Average[]; loading: boolean; ready: boolean }) {
  return <div role="status" className={styles.summary}>
    {loading ? <SkeletonBox className={styles.levelLoading} /> : !ready ? <span>Averages unavailable</span> :
      !levels.length ? <span>No qualifying trades yet</span> :
      levels.map(level => <span key={level.side} title={level.count + (level.count === 1 ? " trade" : " trades")}>
        Avg {level.side} <strong>{level.label}</strong>
      </span>)}
  </div>;
}

function Traders({ groups }: { groups: Groups }) {
  const { smart, top, loading, marks } = groups;
  return <>
    <Choice title="Smart Money" setting={smart} count={smart.wallets} hint="Profitable across Blast" />
    {smart.on && <SummaryRow levels={smart.levels} loading={loading} ready={smart.wallets !== undefined} />}
    <Choice title="Top Traders" setting={top} count={top.wallets} hint="Top 10% by profit on this coin" />
    {top.on && <SummaryRow levels={top.levels} loading={loading} ready={top.wallets !== undefined} />}
    {(top.on || smart.on) && <Choice title="Trade markers" setting={marks}
      hint={top.on && smart.on ? "● Smart Money  ·  ◆ Top Traders" : "Recent buys and sells"} />}
  </>;
}

/** Same controls in the desktop chart menu and phone sheet. */
export function TradeLevelSettings({ on, toggle, result, pending, groups }: Toggle & Readonly<{
  result: Summary | null; pending: boolean; groups?: Groups | null;
}>) {
  return <div className={styles.tradeLevels}>
    {groups && <Traders groups={groups} />}
    <Choice title="Large trades" setting={{ on, toggle }} hint="Top 10% per side · Min. 2" />
    {on && <SummaryRow levels={result?.levels ?? []} loading={pending} ready={!!result} />}
    {on && result && <span>Last {result.sample} trades</span>}
  </div>;
}
