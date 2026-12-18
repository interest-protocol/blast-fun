"use client";

import { useId, useState } from "react";
import { InfoIcon, PeopleIcon } from "../../Icons.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { KitPopover, KitPopoverTrigger, KitPopoverPanel } from "../../kit/KitPopover.tsx";
import { KitSheet, KitSheetTrigger, KitSheetPopup, KitSheetHeader, KitSheetClose } from "../../kit/KitSheet.tsx";
import { Switch } from "../../kit/Switch.tsx";
import { SkeletonBox } from "../../Skeleton.tsx";
import { SignalGlyph, type SignalName } from "./wallet-concepts.tsx";
import { MIN_TRADE_SIZES, minTradeLabel, type MinTradeChoice } from "./overlay-choices.ts";
import { smartMoneyRule } from "./smart-money-rule.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import styles from "./TradeLevelSettings.module.css";

type Average = Readonly<{ side: "buy" | "sell"; count: number; label: string }>;
type Summary = Readonly<{ sample: number; levels: readonly Average[] }>;
type Toggle = Readonly<{ on: boolean; toggle: (value: boolean) => void }>;
type Filter = Toggle & Readonly<{ paused?: boolean; pause?: () => void }>;
type Group = Filter & Readonly<{ wallets?: number; levels: readonly Average[] }>;
type Groups = Readonly<{ smart: Group; top: Group; marks: Toggle; loading: boolean; priced?: boolean; profitable?: number; smartRule?: SmartMoneyRule }>;

type ChoiceTitle = SignalName | "Trade markers" | "Average entry & exit" | "Traders per candle" | "Your trades";
/** A reference line's switch: the chart draws it across the plot with its value on the price axis. */
export type KeyLine = Toggle & Readonly<{ id: string; label: string; hint: string }>;

const keyNames: Record<ChoiceTitle, readonly [string, string]> = {
  Dev: ["Dev buy", "Dev sell"],
  "Smart Money": ["Smart Money buy", "Smart Money sell"],
  "Top Traders": ["Top trader buy", "Top trader sell"],
  "Large trades": ["Whale buy", "Whale sell"],
  "Traders per candle": ["Buying wallet", "Selling wallet"],
  "Trade markers": ["Buy marker", "Sell marker"],
  "Average entry & exit": ["Average entry", "Average exit"],
  "Your trades": ["Your buy", "Your sell"],
};

function KeyPair({ title }: Readonly<{ title: ChoiceTitle }>) {
  return <span className={styles.signs} aria-hidden="true">
    {keyNames[title].map((say, index) => <HoverTip inPanel key={say} say={say}>
      <span className={styles.sign} data-side={index ? "sell" : "buy"}>
        <KeySymbol title={title} side={index ? "sell" : "buy"} />
      </span>
    </HoverTip>)}
  </span>;
}

function KeySymbol({ title, side }: Readonly<{ title: ChoiceTitle; side: "buy" | "sell" }>) {
  if (title === "Trade markers") return <svg className={styles.arrow} viewBox="0 0 16 16">
    <path d={side === "buy" ? "M8 14V2M3 7l5-5 5 5" : "M8 2v12m5-5-5 5-5-5"} />
  </svg>;
  // Your trades are drawn as your own bubble is: a wallet ringed in ink. The dashed line is the "Your entry" level.
  if (title === "Your trades") return <span className={styles.wallet} data-own="" />;
  if (title === "Traders per candle" || title === "Average entry & exit") {
    return <span className={title === "Traders per candle" ? styles.wallet : styles.line} />;
  }
  return <SignalGlyph name={title} side={side} />;
}

type LevelStatus = { levels: readonly Average[]; loading: boolean; ready: boolean; sample?: number };

function levelMessage({ levels, loading, ready }: LevelStatus) {
  if (loading) return "Loading averages…";
  if (!ready) return "Averages unavailable";
  return levels.length ? null : "No qualifying trades yet";
}

function tradeCount(count: number) {
  return count + (count === 1 ? " trade" : " trades");
}

function describeLevels(status: LevelStatus) {
  const message = levelMessage(status);
  const details = message ? [message] : status.levels.map(level => "Avg " + level.side + " " + level.label + " (" + tradeCount(level.count) + ")");
  if (!status.loading && status.sample) details.push("Last " + tradeCount(status.sample));
  return details.join(" · ");
}

function Choice({ title, hint, setting, count, info, highlight, status }: { status?: LevelStatus; highlight?: (group: string | null) => void; title: ChoiceTitle; hint: string; setting: Toggle; count?: number; info: boolean }) {
  const id = useId();
  if (info) return <div className={styles.definition}>
    <strong>{title}{setting.on && count !== undefined && <span className={styles.tally}> · {count} {count === 1 ? "wallet" : "wallets"}</span>}</strong>
    <span>{hint}</span>
  </div>;
  const detail = [hint];
  if (setting.on && count !== undefined) detail.push(count + (count === 1 ? " wallet" : " wallets"));
  if (setting.on && status) detail.push(describeLevels(status));
  const description = detail.join(" · ");
  const pick = () => highlight?.(title === "Smart Money" ? "Smart" : title === "Top Traders" ? "Top 10%" : "Large");
  const clear = () => highlight?.(null);
  return <div data-ui-row="" className={styles.choice} onPointerEnter={pick} onPointerLeave={clear} onFocus={pick} onBlur={clear}>
    <label htmlFor={id}><HoverTip inPanel say={title} hint={description}><strong>{title}</strong></HoverTip><KeyPair title={title} /></label>
    <HoverTip inPanel say={keyNames[title].join(" · ")} hint={description}>
      <Switch id={id} aria-label={title} aria-description={description} checked={setting.on} onCheckedChange={setting.toggle} />
    </HoverTip>
  </div>;
}

function LineChoice({ line, info }: Readonly<{ line: KeyLine; info: boolean }>) {
  const id = useId();
  if (info) return <div className={styles.definition}><strong>{line.label}</strong><span>{line.hint}</span></div>;
  return <div data-ui-row="" className={styles.choice}>
    <label htmlFor={id}><HoverTip inPanel say={line.label} hint={line.hint}><strong>{line.label}</strong></HoverTip>
      <span className={styles.signs} aria-hidden="true"><span className={styles.sign} data-side="line"><span className={styles.line} /></span></span>
    </label>
    <Switch id={id} aria-label={line.label} aria-description={line.hint} checked={line.on} onCheckedChange={line.toggle} />
  </div>;
}

function SummaryRow(status: LevelStatus) {
  const message = levelMessage(status);
  return <div role="status" className={styles.summary}>
    {status.loading ? <SkeletonBox className={styles.levelLoading} /> : message ? <span>{message}</span> :
      status.levels.map(level => <span key={level.side} title={tradeCount(level.count)}>
        Avg {level.side} <strong>{level.label}</strong>
      </span>)}
  </div>;
}

function Traders({ groups, info, highlight }: { highlight?: Levels["setFocus"]; groups: Groups; info: boolean }) {
  const { smart, top, loading, priced = true, smartRule } = groups;
  const smartStatus = { levels: smart.levels, loading, ready: priced && smart.wallets !== undefined };
  const topStatus = { levels: top.levels, loading, ready: priced && top.wallets !== undefined };
  return <>
    <Choice info={info} title="Smart Money" highlight={highlight} setting={smart} status={smartStatus} count={smart.wallets} hint={smartMoneyRule(smartRule).short} />
    {info && smart.on && <SummaryRow {...smartStatus} />}
    <Choice info={info} title="Top Traders" highlight={highlight} setting={top} status={topStatus} count={top.wallets} hint="Top 10% by profit on this coin" />
    {info && top.on && <SummaryRow {...topStatus} />}

  </>;
}

type Levels = Filter & Readonly<{ averages?: Toggle; setFocus?: (group: string | null) => void; result: Summary | null; pending: boolean; groups?: Groups | null }>;

/** Trade averages and markers in the Traders popover and phone sheet. */
export function TradeLevelSettings({ on, toggle, result, pending, groups, setFocus, info = false, display = false }: Levels & { info?: boolean; display?: boolean }) {
  if (display && groups) return <Choice info={info} title="Trade markers" setting={groups.marks} hint="Open a marker for trade times. Dots show other groups on this candle. A plus means more trades." />;
  const status = { levels: result?.levels ?? [], loading: pending, ready: !!result, sample: result?.sample };
  return <div className={styles.tradeLevels}>
    {groups && <Traders groups={groups} info={info} highlight={setFocus} />}
    <Choice info={info} title="Large trades" status={status} highlight={setFocus} setting={{ on, toggle }} hint="Top 10% by size, at least two per side. Based on the latest 100 eligible swaps in this pool." />
    {info && on && <SummaryRow {...status} />}
    {info && on && !pending && !!result?.sample && <span>Last {tradeCount(result.sample)}</span>}
  </div>;
}

// A selected group always needs an output. Traders per candle and developer trades are independent.
function linkedDisplays(levels: Levels | null): Levels | null {
  if (!levels) return null;
  const { groups, averages } = levels;
  const marks = groups?.marks;
  const filters = [groups?.smart, groups?.top, levels];
  function select(group: Toggle) {
    return (enabled: boolean) => {
      for (const filter of filters) if (filter?.paused && filter !== group) filter.toggle(false);
      group.toggle(enabled);
      if (enabled && !marks?.on && !averages?.on) (marks ?? averages)?.toggle(true);
    };
  }
  function display(mode: Toggle, other?: Toggle) {
    return { on: mode.on, toggle(enabled: boolean) {
      if (!other?.on) {
        for (const filter of filters) {
          if (enabled && filter?.paused) filter.toggle(true);
          if (!enabled && filter?.on) filter.pause?.();
        }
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

/** Everything the chart can draw over its candles beyond the candles themselves. */
export type Overlays = Readonly<{
  dev?: Toggle; wallets: Toggle; levels: Levels | null;
  /** The smallest trade drawn as a marker. */
  size?: MinTradeChoice;
  own?: Toggle;
  lines?: readonly KeyLine[];
  hideAll?: () => void;
  reset?: () => void;
}>;

/** One panel for trade markers, traders per candle, reference lines and averages. Opening it never changes the chart. */
export function TradersMenu({ phone, className, allVenues, ...overlays }: Overlays & Readonly<{ phone: boolean; allVenues?: boolean; className?: string }>) {
  const { levels, hideAll, reset } = overlays;
  const [info, setInfo] = useState(false);
  const title = info ? "Overlay guide" : "Overlays";
  // Keep the tap guide for the phone sheet and wide touchscreens without hover.
  const action = <KitButton variant="text" size="lg" className={styles.info} data-touch-guide={!phone && !info || undefined}
    aria-label={info ? "Back to switches" : "Overlay info"} onClick={() => { levels?.setFocus?.(null); setInfo(!info); }}>
    {info ? "Back" : <InfoIcon />}
  </KitButton>;
  function onOpenChange(open: boolean) {
    levels?.setFocus?.(null);
    if (open) setInfo(false);
  }
  const label = allVenues ? "Overlays, all venues" : "Overlays";
  // The word names the menu wherever it fits (down to a 360 px phone): a lone people icon reads as a profile or follow
  // button. The chart's phone row falls back to the icon alone only when nothing else fits beside it.
  const trigger = <DisclosureButton variant="ghost" size="md" className={className} leadingIcon={<PeopleIcon />} aria-label={label} title={label}>Overlays</DisclosureButton>;
  const controls = <TraderChoices key={title} info={info} allVenues={allVenues} {...overlays} levels={linkedDisplays(levels)} />;
  const footer = !info && (hideAll || reset) ? <div className={styles.footer}>
    {hideAll && <KitButton size="sm" variant="text" onClick={hideAll}>Hide all</KitButton>}
    {reset && <KitButton size="sm" variant="text" onClick={reset}>Reset</KitButton>}
  </div> : null;
  if (phone) return <KitSheet onOpenChange={onOpenChange}>
    <KitSheetTrigger render={trigger} />
    <KitSheetPopup>
      <KitSheetHeader title={title} end={action} />
      {controls}
      {footer}
      <KitSheetClose render={<KitButton block size="lg" variant="primary">Done</KitButton>} />
    </KitSheetPopup>
  </KitSheet>;
  return <KitPopover onOpenChange={onOpenChange}>
    <KitPopoverTrigger render={trigger} />
    <KitPopoverPanel beside title={title} end={action}>{controls}{footer}</KitPopoverPanel>
  </KitPopover>;
}

function TraderChoices({ info, dev, levels, wallets, allVenues, size, own, lines }: Overlays & Readonly<{ info: boolean; allVenues?: boolean }>) {
  return <div className={styles.controls}>
    {size ? <>
      <h3>Trade size</h3>
      {info ? <div className={styles.definition}><span>Markers show trades at least this size. Dev sells and your own trades always show.</span></div>
        : <Seg aria-label="Smallest trade shown" className={styles.size} size="md" fit items={MIN_TRADE_SIZES.map(value => ({ value: String(value), label: minTradeLabel(value) }))}
          value={String(size.value)} onValueChange={value => size.set(Number(value) as MinTradeChoice["value"])} />}
    </> : null}
    <h3>Who{!info && <span className={styles.key} aria-hidden="true"><span>Buy</span><span>Sell</span></span>}</h3>
    {own && <Choice info={info} title="Your trades" hint="Your connected wallet's buys and sells" setting={own} />}
    {dev && <Choice info={info} title="Dev" hint="Dev buys and sells, vesting and transfers" setting={dev} />}
    {levels && <TradeLevelSettings {...levels} info={info} />}
    {!!lines?.length && <>
      <h3>Lines</h3>
      {lines.map(line => <LineChoice key={line.id} line={line} info={info} />)}
    </>}
    <h3>Display</h3>
    {info && levels && <div className={styles.definition}><span>Choose a group to show its trades. Switch between markers and averages to see the same groups.</span></div>}
    {levels?.averages && <Choice info={info} title="Average entry & exit" setting={levels.averages} hint="Volume-weighted buys and sells for the selected groups and venues. The chart range does not change the sample." />}
    {levels?.groups && <TradeLevelSettings {...levels} info={info} display />}
    <Choice info={info} title="Traders per candle" hint={allVenues ? "Wallets across all venues" : "Wallets on each candle. Open a count to see the wallets."} setting={wallets} />
  </div>;
}
