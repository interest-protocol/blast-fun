"use client";

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { EyeIcon, EyeOffIcon, InfoIcon, PeopleIcon } from "../../Icons.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { KitPopover, KitPopoverTrigger, KitPopoverPanel } from "../../kit/KitPopover.tsx";
import { KitSheet, KitSheetTrigger, KitSheetPopup, KitSheetHeader, KitSheetClose } from "../../kit/KitSheet.tsx";
import { Switch } from "../../kit/Switch.tsx";
import { BackButton } from "../../PageBack.tsx";
import { SkeletonBox } from "../../Skeleton.tsx";
import { localTime } from "@blast/core/lib/format.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import { TraderTag } from "./wallet-concepts.tsx";
import { MIN_TRADE_SIZES, minTradeLabel, type MinTradeChoice } from "./overlay-choices.ts";
import { SIGNAL_CONCEPTS, signalDetail, type SignalName, type TradePlace } from "./wallet-tags.ts";
import styles from "./TradeLevelSettings.module.css";

type Average = Readonly<{ side: "buy" | "sell"; count: number; label: string; group?: string }>;
/**
 * What the groups that are on found. `sample`: how many recent swaps both were looked up in. `whalesSince`: where the
 * coin's big trades begin, null when they go back to its first. Each is missing while its own trades could not be read.
 */
type Summary = Readonly<{ sample?: number; whalesSince?: number | null; levels: readonly Average[] }>;
type Toggle = Readonly<{ on: boolean; toggle: (value: boolean) => void }>;
/** Smart Money's own list of wallets: how its read went, and the rule it states. */
type SmartList = Readonly<{ list?: "loading" | "ready" | "failed"; rule?: SmartMoneyRule }>;
type Groups = Readonly<{ smart: Toggle & SmartList }>;

type ChoiceTitle = SignalName | "Your trades" | "Following" | "All traders";
/** A reference line's switch: the chart draws it across the plot with its value on the price axis. */
export type KeyLine = Toggle & Readonly<{ id: string; label: string; hint: string }>;

const keyNames: Record<ChoiceTitle, readonly [string, string]> = {
  Dev: ["Dev buy", "Dev sell"],
  "Smart Money": ["Smart Money buy", "Smart Money sell"],
  Whale: ["Whale buy", "Whale sell"],
  "All traders": ["Buying wallet", "Selling wallet"],
  "Your trades": ["Your buy", "Your sell"],
  Following: ["Someone you follow bought", "Someone you follow sold"],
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
  // Your trades are drawn as your own bubble is: a wallet ringed in ink. The dashed line is the "Your entry" level.
  if (title === "Your trades") return <span className={styles.wallet} data-own="" />;
  if (title === "Following" || title === "All traders") return <span className={styles.wallet} />;
  return <TraderTag concepts={[SIGNAL_CONCEPTS[title]]} side={side} />;
}

type AveragedGroup = Exclude<SignalName, "Dev">;
/**
 * Which trades a group averages, in words: `reach`, null while that is not known, and what it says when they hold none
 * of its own, whole and as short as a row has room for. `sample` counts them when they are the newest ones.
 */
type LevelReach = Readonly<{ ready: boolean; reach: string | null; none: string; noneShort: string; sample?: number }>;
type LevelStatus = LevelReach & Readonly<{ group: AveragedGroup; levels: readonly Average[]; loading: boolean }>;

const NO_RECENT = { "Smart Money": "No recent Smart Money", Whale: "No recent whale trades" } as const;

const UNAVAILABLE = "Unavailable";

function recentReach(group: AveragedGroup, sample: number | undefined): LevelReach {
  return { ready: sample !== undefined, reach: "From the last 100 trades", none: NO_RECENT[group], noneShort: "None recent", sample };
}

/** The time when it is today, else the day, both in the viewer's zone as on the chart. */
function sinceText(ms: number) {
  const at = new Date(ms);
  if (at.toDateString() === new Date().toDateString()) return localTime(ms);
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** Whales come from the coin's big trades back to `sinceMs`, or to its first one. */
function searchedReach(sinceMs: number | null): LevelReach {
  if (sinceMs === null) return { ready: true, reach: "From all trades", none: "No whale trades yet", noneShort: "None yet" };
  const since = sinceText(sinceMs);
  return { ready: true, reach: `From trades since ${since}`, none: `None since ${since}`, noneShort: `None since ${since}` };
}

function foundLevels(result: Summary | null, group: AveragedGroup) {
  return { group, levels: result?.levels.filter(level => level.group === group) ?? [] };
}

/** Smart Money needs its own list of wallets besides the newest trades. */
function smartReach(result: Summary | null, list: SmartList["list"]): LevelReach {
  const recent = recentReach("Smart Money", result?.sample);
  return { ...recent, ready: recent.ready && list !== "failed" };
}

/** Without the big trades (a coin that has no such list, or a failed read) whales are the newest trades' own. */
function whaleReach(result: Summary | null, settled: boolean): LevelReach {
  if (result?.whalesSince !== undefined) return searchedReach(result.whalesSince);
  const recent = recentReach("Whale", result?.sample);
  return settled ? recent : { ...recent, reach: null };
}

function levelMessage(status: LevelStatus) {
  if (status.loading) return null;
  return status.levels.length ? null : status.none;
}

function tradeCount(count: number) {
  return count + (count === 1 ? " trade" : " trades");
}

function noneOf(sample: number) {
  if (!sample) return "No trades yet";
  return sample === 1 ? "Not in the last trade" : "None of the last " + tradeCount(sample);
}

function describeLevels(status: LevelStatus) {
  const { levels, loading, reach, none, sample } = status;
  if (loading) return reach;
  if (!levels.length) return sample === undefined ? none : noneOf(sample);
  const details = levels.map(level => "Avg " + level.side + " " + level.label + " (" + tradeCount(level.count) + ")");
  return [...details, sample ? "Last " + tradeCount(sample) : reach].join(" · ");
}

/** Why a group that is on draws nothing; null when it draws, or its trades are still loading. Short: it shares one line with the group's name and switch. */
function emptyNote({ levels, loading, noneShort }: LevelStatus) {
  return loading || levels.length ? null : noneShort;
}

/** A failed read never says "none": nobody looked. */
function withFailure(status: LevelStatus): LevelStatus {
  return status.loading || status.ready ? status : { ...status, none: UNAVAILABLE, noneShort: UNAVAILABLE, sample: undefined };
}

/** A group that is on and could not be read has nothing to offer, so the menu opens without its row. One that is off was never read. */
function readable(on: boolean, { loading, ready }: LevelStatus) {
  return !on || loading || ready;
}

function Choice({ title, hint, setting, info, status }: { status?: LevelStatus; title: ChoiceTitle; hint: string; setting: Toggle; info: boolean }) {
  const id = useId();
  if (info) return <div className={styles.definition}><strong>{title}</strong><span>{status?.reach ? `${hint} ${status.reach}.` : hint}</span></div>;
  const levels = status && (setting.on ? describeLevels(status) : status.reach);
  const description = levels ? `${hint} · ${levels}` : hint;
  // The row draws its marks while it waits, so only the switch says that its averages are on their way.
  const spoken = setting.on && status?.loading ? `${description} · Loading averages` : description;
  const note = setting.on && status ? emptyNote(status) : null;
  return <div data-ui-row="" className={styles.choice}>
    <label htmlFor={id}><HoverTip inPanel say={title} hint={description}><strong>{title}</strong></HoverTip>
      {note ? <span className={styles.none}>{note}</span> : <KeyPair title={title} />}
    </label>
    <HoverTip inPanel say={keyNames[title].join(" · ")} hint={description}>
      <Switch size="xs" id={id} aria-label={title} aria-description={spoken} checked={setting.on} onCheckedChange={setting.toggle} />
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
    <Switch size="xs" id={id} aria-label={line.label} aria-description={line.hint} checked={line.on} onCheckedChange={line.toggle} />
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

/** One averaged group's row. A read that fails while the menu is open keeps it until the next opening: the switch just pressed never leaves the finger or the keyboard. */
function GroupChoice({ status, ...choice }: Parameters<typeof Choice>[0] & { status: LevelStatus }) {
  const canRead = readable(choice.setting.on, status);
  const [opened, setOpened] = useState(canRead);
  if (canRead && !opened) setOpened(true);
  if (!canRead && !opened) return null;
  return <>
    <Choice {...choice} status={status} />
    {choice.info && choice.setting.on && <SummaryRow {...status} />}
  </>;
}

type Levels = Toggle & Readonly<{ result: Summary | null; pending: boolean; groups?: Groups | null; place?: TradePlace }>;

/** One spoken wait for both groups, then how many trades the averages of the newest ones cover. */
function AveragesNote({ pending, sample }: { pending: boolean; sample?: number }) {
  if (pending) return <span role="status" className="sr-only">Loading averages</span>;
  return sample ? <span>Last {tradeCount(sample)}</span> : null;
}

/** The trader groups in the Overlays popover and phone sheet: whose trades the chart marks. The guide adds what they paid on average. */
export function TradeLevelSettings({ on, toggle, result, pending, groups, place, info = false }: Levels & { info?: boolean }) {
  const { list, rule } = groups?.smart ?? {};
  const smartStatus = withFailure({ ...foundLevels(result, "Smart Money"), ...smartReach(result, list), loading: pending || list === "loading" });
  const whaleStatus = withFailure({ ...foundLevels(result, "Whale"), ...whaleReach(result, on && !pending), loading: pending });
  // A group that could not be read averages nothing, so it counts no trades.
  const sample = (groups?.smart.on ? smartStatus.sample : undefined) ?? (on ? whaleStatus.sample : undefined);
  return <div className={styles.tradeLevels}>
    {groups && <GroupChoice info={info} title="Smart Money" setting={groups.smart} status={smartStatus} hint={signalDetail("Smart Money", place, rule)} />}
    <GroupChoice info={info} title="Whale" setting={{ on, toggle }} status={whaleStatus} hint={signalDetail("Whale", place)} />
    {info && (on || groups?.smart.on) && <AveragesNote pending={pending} sample={sample} />}
  </div>;
}

/** Everything the chart can draw over its candles beyond the candles themselves. */
export type Overlays = Readonly<{
  dev?: Toggle;
  /** The people the viewer follows; absent when none of them can be named. */
  following?: Toggle;
  wallets: Toggle; levels: Levels | null;
  /** The smallest trade drawn as a marker. */
  size?: MinTradeChoice;
  own?: Toggle;
  lines?: readonly KeyLine[];
  visibility?: Toggle;
  reset?: () => void;
}>;

function OverlayFooter({ visibility, reset }: Pick<Overlays, "visibility" | "reset">) {
  if (!visibility && !reset) return null;
  return <div className={styles.footer}>
    {visibility && <KitButton size="sm" variant="text" icon={visibility.on ? <EyeIcon /> : <EyeOffIcon />}
      onClick={() => visibility.toggle(!visibility.on)}>{visibility.on ? "Hide overlays" : "Show overlays"}</KitButton>}
    {reset && <KitButton size="sm" variant="text" onClick={reset}>Reset</KitButton>}
  </div>;
}

/** Px between the Overlays button and its panel: past the price axis. The panel's own width, and its room to the window's edge. */
const PANEL_OFFSET = 64, PANEL_WIDTH = 320, PANEL_EDGE = 13;

/**
 * Where the panel hangs. It stands beside the chart where there is room; on a tablet the chart ends at the window's edge,
 * so it opens over the chart's oldest candles, under the button's row, and the newest ones stay in view.
 */
export function panelAnchor(button: Pick<DOMRect, "x" | "y" | "width" | "height">, chart: Pick<DOMRect, "x"> | undefined, windowWidth: number) {
  const { x, y, width, height } = button;
  if (!chart || x + width + PANEL_OFFSET + PANEL_WIDTH + PANEL_EDGE <= windowWidth) return { x, y, width, height };
  return { x: Math.max(0, chart.x) + PANEL_EDGE - PANEL_OFFSET, y: y + height + 8, width: 0, height: 0 };
}

/** One panel for the trade size, whose trades the chart marks, and its reference lines. Opening it never changes the chart. */
export function TradersMenu({ phone, className, allVenues, ...overlays }: Overlays & Readonly<{ phone: boolean; allVenues?: boolean; className?: string }>) {
  const { reset, visibility } = overlays;
  const [info, setInfo] = useState(false);
  const turn = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [anchor] = useState(() => ({
    // The panel follows the button's own moves too, as when a notice comes in over the chart.
    get contextElement() { return opener.current ?? undefined; },
    getBoundingClientRect: () => {
      const button = opener.current;
      const { x = 0, y = 0, width = 0, height = 0 } = button ? panelAnchor(button.getBoundingClientRect(), button.closest("[data-compact-chart]")?.getBoundingClientRect(), window.innerWidth) : {};
      return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
    },
  }));
  /** The guide's button and its way back stand in one place, so the keyboard stays on whichever is there. */
  function show(next: boolean) {
    flushSync(() => setInfo(next));
    turn.current?.focus({ preventScroll: true });
  }
  const title = info ? "Overlay guide" : "Overlays";
  // Keep the tap guide for the phone sheet and wide touchscreens without hover.
  const action = info
    ? <BackButton ref={turn} aria-label="Back to switches" className={styles.back} label="Back" onClick={() => show(false)} />
    : <KitButton ref={turn} variant="text" size="lg" className={styles.info} data-touch-guide={!phone || undefined}
      aria-label="Overlay info" onClick={() => show(true)}><InfoIcon /></KitButton>;
  function onOpenChange(open: boolean) {
    if (open) setInfo(false);
  }
  const hidden = visibility?.on === false;
  const word = hidden ? "Overlays off" : "Overlays";
  const label = allVenues ? `${word}, all venues` : word;
  // The word names the menu wherever it fits (down to a 360 px phone): a lone people icon reads as a profile or follow
  // button. The chart's phone row falls back to the icon alone only when nothing else fits beside it.
  const trigger = <DisclosureButton variant="ghost" size="md" className={className} leadingIcon={hidden ? <EyeOffIcon /> : <PeopleIcon />} aria-label={label} title={label} data-overlays-off={hidden || undefined}>{word}</DisclosureButton>;
  const controls = <TraderChoices key={title} info={info} phone={phone} allVenues={allVenues} {...overlays} />;
  const footer = info ? null : <OverlayFooter visibility={visibility} reset={reset} />;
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
    <KitPopoverTrigger ref={opener} render={trigger} />
    <KitPopoverPanel beside anchor={anchor} sideOffset={PANEL_OFFSET} className={styles.panel} title={title} end={action}>{controls}{footer}</KitPopoverPanel>
  </KitPopover>;
}

/** The smallest trade the chart marks, or what that choice means in the guide. */
function TradeSize({ info, phone, size }: Readonly<{ info: boolean; phone: boolean; size: MinTradeChoice }>) {
  return <>
    <h3>Trade size</h3>
    {info ? <div className={styles.definition}><span>The chart marks trades of at least this size. Dev sells, your own trades and trades of unknown size always show.</span></div>
      : <Seg aria-label="Smallest trade shown" size={phone ? "md" : "sm"} fit items={MIN_TRADE_SIZES.map(value => ({ value: String(value), label: minTradeLabel(value) }))}
        value={String(size.value)} onValueChange={value => size.set(Number(value) as MinTradeChoice["value"])} />}
  </>;
}

function TraderChoices({ info, phone, visibility, dev, following, levels, wallets, allVenues, size, own, lines }: Overlays & Readonly<{ info: boolean; phone: boolean; allVenues?: boolean }>) {
  return <div className={styles.controls} inert={!info && visibility?.on === false}>
    {size ? <TradeSize info={info} phone={phone} size={size} /> : null}
    <h3>Who{!info && <span className={styles.key} aria-hidden="true"><span>Buy</span><span>Sell</span></span>}</h3>
    {own && <Choice info={info} title="Your trades" hint="Your linked wallets' buys and sells" setting={own} />}
    {following && <Choice info={info} title="Following" hint="Buys and sells by people you follow" setting={following} />}
    {dev && <Choice info={info} title="Dev" hint="Dev buys and sells, vesting and transfers" setting={dev} />}
    {levels && <TradeLevelSettings {...levels} info={info} />}
    <Choice info={info} title="All traders" hint={allVenues ? "Wallets across all venues" : "Every wallet's trades. A number counts the trades in one mark: open it to see them all."} setting={wallets} />
    {!!lines?.length && <>
      <h3>Lines</h3>
      {lines.map(line => <LineChoice key={line.id} line={line} info={info} />)}
    </>}
  </div>;
}
