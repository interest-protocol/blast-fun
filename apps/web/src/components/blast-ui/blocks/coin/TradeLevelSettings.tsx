"use client";

import { useRef } from "react";
import { PeopleIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitPopover, KitPopoverTrigger, KitPopoverClose } from "../../kit/KitPopover.tsx";
import { KitSheet, KitSheetTrigger, KitSheetPopup, KitSheetHeader, KitSheetClose } from "../../kit/KitSheet.tsx";
import { Popover, PopoverSurface } from "../../Popover.tsx";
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

type Levels = Toggle & Readonly<{ result: Summary | null; pending: boolean; groups?: Groups | null }>;

/** Trade averages and markers in the Traders popover and phone sheet. */
export function TradeLevelSettings({ on, toggle, result, pending, groups }: Levels) {
  return <div className={styles.tradeLevels}>
    {groups && <Traders groups={groups} />}
    <Choice title="Large trades" setting={{ on, toggle }} hint="Top 10% per side · Min. 2" />
    {on && <SummaryRow levels={result?.levels ?? []} loading={pending} ready={!!result} />}
    {on && result && <span>Last {result.sample} trades</span>}
  </div>;
}

/** One panel for wallet bubbles, execution levels and fills. Opening it never changes the chart. */
export function TradersMenu({ phone, className, dev, wallets, levels, allVenues }: Readonly<{
  phone: boolean; allVenues?: boolean; className?: string; dev?: Toggle; wallets: Toggle; levels: Levels | null;
}>) {
  const panel = useRef<HTMLDivElement>(null);
  const active = wallets.on || levels?.on || levels?.groups?.smart.on || levels?.groups?.top.on;
  const trigger = <IconButton size="lg" className={className} aria-label={allVenues ? "Traders, all venues" : "Traders"} title="Traders" data-active={active || undefined}>
    <PeopleIcon />
  </IconButton>;
  const controls = <div className={styles.controls}>
    {dev && <Choice title="Dev" hint="Creator buys and sells" setting={dev} />}
    <Choice title="Trader bubbles" hint={allVenues ? "Wallets across all venues" : "Wallets on each candle"} setting={wallets} />
    {levels && <TradeLevelSettings {...levels} />}
  </div>;
  if (phone) return <KitSheet>
    <KitSheetTrigger render={trigger} />
    <KitSheetPopup>
      <KitSheetHeader title="Traders" />
      {controls}
      <KitSheetClose render={<KitButton block size="lg" variant="primary">Done</KitButton>} />
    </KitSheetPopup>
  </KitSheet>;
  return <KitPopover>
    <KitPopoverTrigger render={trigger} />
    <PopoverSurface positioner={{ align: "end", sideOffset: 8, collisionPadding: 12, className: styles.layer }}
      popup={{ className: styles.panel, ref: panel, initialFocus: panel }}>
      <div className={styles.head}><Popover.Title>Traders</Popover.Title><KitPopoverClose /></div>
      {controls}
    </PopoverSurface>
  </KitPopover>;
}
