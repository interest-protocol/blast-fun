"use client";

import { useRef, useState } from "react";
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

function Choice({ title, hint, setting, count, info, highlight }: { highlight?: (group: string | null) => void; title: string; hint: string; setting: Toggle; count?: number; info: boolean }) {
  if (info) return <div className={styles.definition}>
    <strong>{title}{setting.on && count !== undefined && <span className={styles.tally}> · {count} {count === 1 ? "wallet" : "wallets"}</span>}</strong>
    <span>{hint}</span>
  </div>;
  const pick = () => highlight?.(title === "Smart Money" ? "Smart" : title === "Top Traders" ? "Top 10%" : "Large");
  const clear = () => highlight?.(null);
  return <div className={styles.choice} onPointerEnter={pick} onPointerLeave={clear} onFocus={pick} onBlur={clear}>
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

function Traders({ groups, info, highlight }: { highlight?: Levels["setFocus"]; groups: Groups; info: boolean }) {
  const { smart, top, loading } = groups;
  return <>
    <Choice info={info} title="Smart Money" highlight={highlight} setting={smart} count={smart.wallets} hint="Profitable across Blast" />
    {info && smart.on && <SummaryRow levels={smart.levels} loading={loading} ready={smart.wallets !== undefined} />}
    <Choice info={info} title="Top Traders" highlight={highlight} setting={top} count={top.wallets} hint="Top 10% by profit on this coin" />
    {info && top.on && <SummaryRow levels={top.levels} loading={loading} ready={top.wallets !== undefined} />}

  </>;
}

type Levels = Toggle & Readonly<{ averages?: Toggle; setFocus?: (group: string | null) => void; result: Summary | null; pending: boolean; groups?: Groups | null }>;

/** Trade averages and markers in the Traders popover and phone sheet. */
export function TradeLevelSettings({ on, toggle, result, pending, groups, setFocus, info = false, display = false }: Levels & { info?: boolean; display?: boolean }) {
  if (display && groups) return <Choice info={info} title="Trade markers" setting={groups.marks} hint={"Recent buys and sells.\n● Smart Money · ◆ Top Traders · ■ Large trades"} />;
  return <div className={styles.tradeLevels}>
    {groups && <Traders groups={groups} info={info} highlight={setFocus} />}
    <Choice info={info} title="Large trades" highlight={setFocus} setting={{ on, toggle }} hint="Top 10% by size, at least two per side. Based on the latest 100 eligible swaps in this pool." />
    {info && on && <SummaryRow levels={result?.levels ?? []} loading={pending} ready={!!result} />}
    {info && on && result && <span>Last {result.sample} trades</span>}
  </div>;
}

// A selected group always needs an output. Wallet bubbles and developer trades are independent.
function useLinkedDisplays(levels: Levels | null): Levels | null {
  const paused = useRef<boolean[]>([]);
  if (!levels) return null;
  const { groups, averages } = levels;
  const marks = groups?.marks;
  function select(group: Toggle) {
    return (enabled: boolean) => {
      paused.current = [];
      group.toggle(enabled);
      if (enabled && !marks?.on && !averages?.on) (marks ?? averages)?.toggle(true);
    };
  }
  function display(mode: Toggle, other?: Toggle) {
    return { on: mode.on, toggle(enabled: boolean) {
      const filters = [groups?.smart, groups?.top, levels];
      if (!other?.on && !enabled) {
        paused.current = filters.map(filter => !!filter?.on);
        for (const filter of filters) if (filter?.on) filter.toggle(false);
      } else if (!other?.on && enabled) {
        filters.forEach((filter, index) => { if (paused.current[index]) filter?.toggle(true); });
        paused.current = [];
      }
      mode.toggle(enabled);
    } };
  }
  return {
    ...levels, toggle: select(levels),
    averages: averages && display(averages, marks),
    groups: groups && {
      ...groups, marks: display(groups.marks, averages),
      smart: { ...groups.smart, toggle: select(groups.smart) },
      top: { ...groups.top, toggle: select(groups.top) },
    },
  };
}

/** One panel for wallet bubbles, execution levels and fills. Opening it never changes the chart. */
export function TradersMenu({ phone, className, dev, wallets, levels, allVenues }: Readonly<{
  phone: boolean; allVenues?: boolean; className?: string; dev?: Toggle; wallets: Toggle; levels: Levels | null;
}>) {
  const [info, setInfo] = useState(false);
  const linked = useLinkedDisplays(levels);
  const title = info ? "Trader guide" : "Traders";
  const action = <KitButton variant="text" size="lg" className={styles.info}
    aria-label={info ? "Back to switches" : "Trader info"} onClick={() => { levels?.setFocus?.(null); setInfo(!info); }}>
    {info ? "Back" : <InfoIcon />}
  </KitButton>;
  function onOpenChange(open: boolean) {
    levels?.setFocus?.(null);
    if (open) setInfo(false);
  }
  const active = dev?.on || wallets.on || levels?.on || levels?.groups?.smart.on || levels?.groups?.top.on;
  const trigger = <IconButton size="lg" className={className} aria-label={allVenues ? "Traders, all venues" : "Traders"} title="Traders" data-active={active || undefined}>
    <PeopleIcon />
  </IconButton>;
  const controls = <TraderChoices key={title} info={info} dev={dev} levels={linked} wallets={wallets} allVenues={allVenues} />;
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
    <KitPopoverPanel beside title={title} end={action}>{controls}</KitPopoverPanel>
  </KitPopover>;
}

function TraderChoices({ info, dev, levels, wallets, allVenues }: Readonly<{
  info: boolean; allVenues?: boolean; dev?: Toggle; wallets: Toggle; levels: Levels | null;
}>) {
  return <div className={styles.controls}>
    <h3>Who</h3>
    {dev && <Choice info={info} title="Developer" hint="Creator buys and sells, vesting and transfers" setting={dev} />}
    {levels && <TradeLevelSettings {...levels} info={info} />}
    <h3>Display</h3>
    {info && levels && <div className={styles.definition}><span>Choose a group to show its trades. Switch between markers and averages to see the same groups.</span></div>}
    <Choice info={info} title="Wallet bubbles" hint={allVenues ? "Wallets across all venues" : "Wallets on each candle. Open a count to see the wallets."} setting={wallets} />
    {levels?.groups && <TradeLevelSettings {...levels} info={info} display />}
    {levels?.averages && <Choice info={info} title="Average entry & exit" setting={levels.averages} hint="Volume-weighted buys and sells for the selected groups and venues. The chart range does not change the sample." />}
  </div>;
}
