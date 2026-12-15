"use client";

import { useState } from "react";
import { InfoIcon, PeopleIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitPopover, KitPopoverTrigger, KitPopoverPanel } from "../../kit/KitPopover.tsx";
import { KitSheet, KitSheetTrigger, KitSheetPopup, KitSheetHeader, KitSheetClose } from "../../kit/KitSheet.tsx";
import { Switch } from "../../kit/Switch.tsx";
import { SkeletonBox } from "../../Skeleton.tsx";
import styles from "./TradeLevelSettings.module.css";

type Average = Readonly<{ side: "buy" | "sell"; count: number; label: string }>;
type Summary = Readonly<{ sample: number; levels: readonly Average[] }>;
type Toggle = Readonly<{ on: boolean; toggle: (value: boolean) => void }>;
type Group = Toggle & Readonly<{ wallets?: number; levels: readonly Average[] }>;
type Groups = Readonly<{ smart: Group; top: Group; marks: Toggle; loading: boolean; profitable?: number }>;

function Choice({ title, hint, setting, count, info }: { title: string; hint: string; setting: Toggle; count?: number; info: boolean }) {
  if (info) return <div className={styles.definition}>
    <strong>{title}{setting.on && !!count && <span className={styles.tally}> · {count} {count === 1 ? "wallet" : "wallets"}</span>}</strong>
    <span>{hint}</span>
  </div>;
  return <div className={styles.choice}>
    <strong>{title}</strong>
    <Switch aria-label={title} aria-description={hint} checked={setting.on} onCheckedChange={setting.toggle} />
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

function Traders({ groups, info }: { groups: Groups; info: boolean }) {
  const { smart, top, loading, marks } = groups;
  return <>
    <Choice info={info} title="Smart Money" setting={smart} count={smart.wallets} hint="Profitable across Blast" />
    {info && smart.on && <SummaryRow levels={smart.levels} loading={loading} ready={smart.wallets !== undefined} />}
    <Choice info={info} title="Top Traders" setting={top} count={top.wallets} hint="Top 10% by profit on this coin" />
    {info && top.on && <SummaryRow levels={top.levels} loading={loading} ready={top.wallets !== undefined} />}
    <Choice info={info} title="Trade markers" setting={marks} hint={"Buys and sells for enabled groups.\n● Smart Money · ◆ Top Traders"} />
  </>;
}

type Levels = Toggle & Readonly<{ result: Summary | null; pending: boolean; groups?: Groups | null }>;

/** Trade averages and markers in the Traders popover and phone sheet. */
export function TradeLevelSettings({ on, toggle, result, pending, groups, info = false }: Levels & { info?: boolean }) {
  return <div className={styles.tradeLevels}>
    {groups && <Traders groups={groups} info={info} />}
    <Choice info={info} title="Large trades" setting={{ on, toggle }} hint="Top 10% by size, at least two per side." />
    {info && on && <SummaryRow levels={result?.levels ?? []} loading={pending} ready={!!result} />}
    {info && on && result && <span>Last {result.sample} trades</span>}
  </div>;
}

/** One panel for wallet bubbles, execution levels and fills. Opening it never changes the chart. */
export function TradersMenu({ phone, className, dev, wallets, levels, allVenues }: Readonly<{
  phone: boolean; allVenues?: boolean; className?: string; dev?: Toggle; wallets: Toggle; levels: Levels | null;
}>) {
  const [info, setInfo] = useState(false);
  const title = info ? "Trader guide" : "Traders";
  const action = <KitButton variant="text" size={phone ? "lg" : "sm"} className={styles.info}
    aria-label={info ? "Back to switches" : "Trader info"} onClick={() => setInfo(!info)}>
    {info ? "Back" : <InfoIcon />}
  </KitButton>;
  function onOpenChange(open: boolean) {
    if (open) setInfo(false);
  }
  const active = wallets.on || levels?.on || levels?.groups?.smart.on || levels?.groups?.top.on;
  const trigger = <IconButton size="lg" className={className} aria-label={allVenues ? "Traders, all venues" : "Traders"} title="Traders" data-active={active || undefined}>
    <PeopleIcon />
  </IconButton>;
  const controls = <div key={title} className={styles.controls}>
    {dev && <Choice info={info} title="Dev" hint="Creator buys and sells, vesting and transfers" setting={dev} />}
    <Choice info={info} title="Trader bubbles" hint={allVenues ? "Wallets across all venues" : "Wallets on each candle"} setting={wallets} />
    {levels && <TradeLevelSettings {...levels} info={info} />}
  </div>;
  if (phone) return <KitSheet onOpenChange={onOpenChange}>
    <KitSheetTrigger render={trigger} />
    <KitSheetPopup>
      <KitSheetHeader title={title} end={action} />
      {controls}
      <KitSheetClose render={<KitButton block size="lg" variant="primary">Done</KitButton>} />
    </KitSheetPopup>
  </KitSheet>;
  return <KitPopover onOpenChange={onOpenChange}>
    <KitPopoverTrigger render={trigger} />
    <KitPopoverPanel title={title} end={action}>{controls}</KitPopoverPanel>
  </KitPopover>;
}
