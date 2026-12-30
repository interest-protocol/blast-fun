"use client";

import { useInspection } from "#web/components/launchpad/activity/trade-view.ts";
import { useActivityCounts, type OlderTheses } from "./activity-counts.ts";
import { TradeFilters } from "#web/components/launchpad/activity/TradeFilters.tsx";
import clsx from "clsx";
import { createPortal } from "react-dom";
import { PanelRightIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { ResizeEdge } from "#web/components/blast-ui/kit/ResizeEdge.tsx";
import { TABLE_LIMITS } from "#web/components/blast-ui/prefs.ts";
import { CoinTradesSide } from "#web/components/blast-ui/blocks/coin/trades-side.ts";
import { previewTableSize, setShellPref, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { Activity, Fragment, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { WHOLE_MAP } from "#web/components/blast-ui/blocks/coin/map-view.ts";
import { useMapLocation } from "./map-location.ts";
import { GroupVisits } from "./GroupVisits.tsx";
import { CurrentMap, useCountingHolders } from "./CurrentMap.tsx";
import { useCoinLinks, useInView } from "./coin-linked-holders.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { HoldersShortcut } from "#web/components/blast-ui/blocks/coin/HoldersShortcut.tsx";
import { CurveSplit } from "./CurveSplit.tsx";
import { RecipientAddress } from "./RecipientAddress.tsx";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { saveListContent, useListContent, type ListVisit } from "#web/components/blast-ui/list-restoration.ts";
import { TradeListRequested } from "#web/components/launchpad/activity/trade-list-requested.ts";
import { SectionBoundary } from "#web/components/launchpad/primitives/SectionBoundary.tsx";
import { Explained } from "./CoinHeaderParts.tsx";
import { numberTiming, type NumberTiming } from "./number-timing.ts";
export { ChartCard } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import { checkLabel, checkNote, judgedChecks, type CheckStats } from "./coin-risk.ts";
import { rowFacts } from "./coin-market-facts.ts";
import { bxAgo } from "@blast/core/lib/format.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";
import type { LastTrade, TradeCounts } from "./listed-pressure.ts";
import { SERVICES_RULE, STAT_WORD, TOP10_NOTE, TOP10_SERVICES_WORD, type CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { SupplyBar } from "#web/components/blast-ui/blocks/coin/SupplyBar.tsx";
import { HoldersMapSwitch, LinkedCheckRow, type HoldersView } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { linkedCheckState, withFewHolders, type LinkedUnits, type LinksRead } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { BuyerCheck } from "./CoinTopTraders.tsx";

import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

export function CoinCover({ cover }: Readonly<{ cover: Readonly<{ url: string; width: number; height: number }> }>) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === cover.url) return null;
  return <a className={styles.aboutCover} data-coin-cover="" aria-label="Open full cover" target="_blank" rel="noopener noreferrer" href={cover.url}>
    {/* Uploaded covers are sanitized WebP files. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img alt="" src={cover.url} referrerPolicy="no-referrer" width={cover.width} height={cover.height} loading="lazy" decoding="async" onError={() => setFailed(cover.url)} ref={(image) => {
      // A cached failure can finish before hydration attaches the error handler.
      if (image?.complete && image.naturalWidth === 0) setFailed(cover.url);
    }} />
  </a>;
}

export function Fact({ label, children, timing, linkHolders, note, inHeader }: Readonly<{ label: string; children: ReactNode; timing?: NumberTiming; linkHolders?: boolean; note?: string; inHeader?: boolean }>) {
  const holders = linkHolders && label === "Holders" && typeof children === "string";
  const explained = note ?? (label === "Top 10" ? TOP10_NOTE : undefined);
  const ruled = label === TOP10_SERVICES_WORD;
  const name = explained ? <Explained note={explained} rule={ruled ? SERVICES_RULE : undefined}>{ruled ? STAT_WORD.top10 : label}</Explained> : label;
  return <div data-market-fact={label} data-in-header={inHeader || undefined} {...numberTiming(timing)}><dt>{name}</dt><dd>
    {holders ? <HoldersShortcut count={children} /> : children}
  </dd></div>;
}

/** One cell of the row: what it is called, what it reads, and when its number last moved. */
export type MarketFact = Readonly<{
  label: string; value: ReactNode; timing?: NumberTiming;
  /** What the label means, opened from it. */
  note?: string;
  /** A desktop coin header shows this one, so the row hides it there (`rowFacts`). */
  inHeader?: boolean;
}>;

/** A fact whose figure has not arrived: the cell keeps its place without a number in it. */
export const ABSENT = <><span aria-hidden="true">&mdash;</span><span className="sr">No figure</span></>;

export function MarketOverview({
  fdv, fdvFigure, fdvTiming, holders, holdersFigure, volume, volumeFigure, supply, venue, tradeId = null, timing, facts: given, inHeader = false,
}: Readonly<{
  fdv?: string | null; fdvFigure?: ReactNode; fdvTiming?: NumberTiming;
  holders?: number | null; holdersFigure?: ReactNode;
  volume?: string | null; volumeFigure?: ReactNode;
  supply?: ReactNode;
  venue?: string | null; tradeId?: string | null;
  timing?: NumberTiming;
  /**
   * The row this screen wants, in its own order, in place of the facts below. The coin page reads
   * Liquidity, 24h volume, Buyers, Holders and Top; a sale reads its own. Same row, same cells, so
   * the two screens cannot drift apart in how a figure is drawn -- only in which figures they show.
   */
  facts?: readonly MarketFact[];
  /** The desktop header shows some of `facts` (`HEADER_FACT_LABELS`), so the row hides them there. */
  inHeader?: boolean;
}>) {
  const fdvLabel = fdv == null ? null : readableUsd(fdv);
  const fdvValue = fdvLabel === null ? fdvFigure : <LiveFigureCue tradeId={tradeId} value={fdvLabel}>{fdvFigure ?? fdvLabel}</LiveFigureCue>;
  const holdersValue = holders == null ? holdersFigure : holders.toLocaleString("en-US");
  const volumeValue = volumeFigure ?? (volume == null ? null : readableUsd(volume));
  const facts: readonly MarketFact[] = given ?? [
    { label: "FDV", value: fdvValue, timing: fdvTiming },
    { label: "Holders", value: holdersValue },
    { label: "Volume 24h", value: volumeValue },
    { label: "Supply", value: supply },
    { label: "DEX", value: venue ? <DexIdentity venue={venue} iconOnly size={18} /> : null },
  ];
  // A screen that names its own row holds that row's shape: a cell whose figure has not arrived
  // (`undefined`) keeps its place and draws a dash, so the row is the same width before and after a
  // read lands and the chart under it never moves. Only a cell this coin can never fill (`null`)
  // goes. The default row keeps dropping both, which is what a sale's row has always done with a
  // DEX it has no venue for, and what the screens built on it are written against.
  const cells = rowFacts(given ?? facts.filter(({ value }) => value != null), inHeader);
  if (cells.every((fact) => fact.inHeader)) return null;
  return <section className={clsx(styles.card, styles.marketStats)} aria-label="Market overview" {...numberTiming(timing)}>
    <dl className={styles.stats} data-layout-inset="">
      {cells.map(({ value, ...fact }) => <Fact key={fact.label} {...fact} linkHolders={!!given}>{value ?? (given ? ABSENT : null)}</Fact>)}
    </dl>
  </section>;
}

/** The window's buying against its selling, as the board draws it under the plot. Wallets are null where nobody counted them. */
export type Pressure = Readonly<{ bought: number; sold: number; buyers: number | null; sellers: number | null; unpriced: number; partial?: boolean; window: string; lastTrade?: LastTrade }>;

/**
 * Which way the window leaned, in one line a trader can read without arithmetic.
 *
 * The bar is dollars, the counts beside it are wallets: a window can be bought by one wallet and
 * sold by forty and still lean green, and that is the thing worth seeing, so both are on the screen
 * rather than one standing in for the other.
 *
 * A window with no priced trade draws no bar, because an empty bar reads as "balanced" when the
 * truth is "not known" -- but it keeps the band's height, so the chart above does not drop 30px
 * when a late read lands. Reserved and empty, never collapsed.
 */
/**
 * Dollars bought less dollars sold, with its own sign: "Net +$4.1K", "Net \u2212$920".
 *
 * A true minus sign, not a hyphen, because this sits beside percentages in the same line and a
 * hyphen reads as a dash between two figures. A net of nothing is "Net $0", not "Net +$0": a
 * window that bought and sold the same did not lean, and a plus sign would say it leaned up.
 */
function netText(pressure: Pressure): string {
  // Less than half a cent is what adding up leaves, not a lean.
  const exact = pressure.bought - pressure.sold;
  const net = Math.abs(exact) < 0.005 ? 0 : exact;
  const size = readableUsd(numberDecimal(Math.abs(net)));
  return net === 0 ? `Net ${size}` : `Net ${net > 0 ? "+" : "\u2212"}${size}`;
}

/** Unknown is a blank that holds its line, never a zero. */
const walletsText = (count: number | null) => count === null ? "\u00a0" : `${count.toLocaleString("en-US")} ${count === 1 ? "wallet" : "wallets"}`;

const tradesText = (count: number, side: "buy" | "sell") => `${count.toLocaleString("en-US")} ${side}${count === 1 ? "" : "s"}`;

/** A dollar split excludes unpriced swaps. The count split includes them. */
function UnpricedTrades({ pressure }: Readonly<{ pressure: Pressure }>) {
  if (pressure.partial) return <p className={styles.pressureNote}>Some trades left out: no price</p>;
  const count = pressure.unpriced;
  if (!count) return null;
  return <p className={styles.pressureNote}>{count.toLocaleString("en-US")} {count === 1 ? "trade" : "trades"} left out: no price</p>;
}

function PressureAge({ at, live }: LastTrade) {
  const now = useCommitClock(at !== null);
  if (at === null) return <>Time unavailable</>;
  const age = now ? bxAgo(at, now) : null;
  const displayText = age === "now" ? "just now" : age ? `${age} ago` : "—";
  return <>{live ? "Last trade" : "Last known trade"} <DateStamp at={at} label="last trade time" displayText={displayText} /></>;
}

/** The net and the period it covers stay independent of the selected chart range. */
function PressureSummary({ pressure }: Readonly<{ pressure: Pressure | TradeCounts }>) {
  const { lastTrade, window } = pressure;
  const showWindow = !lastTrade || window !== "last trade" || lastTrade.at === null;
  return <span className={styles.pressureNet}>
    {"bought" in pressure && <span className={styles.pressureAmount}>{netText(pressure)}<span className={styles.pressureDivider}> · </span></span>}
    <span className={styles.pressureWindow}>
      {showWindow && window}
      {showWindow && lastTrade && " · "}
      {lastTrade && <PressureAge {...lastTrade} />}
    </span>
  </span>;
}

export function PressureBar({ pressure, listed = false }: Readonly<{ pressure: Pressure | TradeCounts | null; listed?: boolean }>) {
  // Reserved by building the same band, not by a height typed in: an empty track (no fill, so it
  // cannot read as "balanced") and a blank row of the same shape, so the two states measure alike
  // whatever the font does.
  //
  // The same shape means all three cells, not one blank span. With one, the filled row and the
  // reserved row agreed only as long as the filled one stayed a single line; measured at 390px the
  // filled row ran to two and the band grew by 17px when a late read landed. The cells are here and
  // the CSS lays the row out in a fixed number of lines at each width, so neither state can wrap
  // into a height the other does not have.
  if (!pressure) return <div aria-hidden="true" className={styles.pressure} data-listed={listed || undefined} data-empty="">
    <div className={styles.pressureTrack} />
    <p className={styles.pressureRow}>
      {/* Three cells, because the filled row has three and a band at two shapes is a band that
          moves. `pressureReserve` is `dev`'s: under 21rem each side's wallet count wraps to a line
          of its own, so the empty state has to reserve that line on each side or the card is one
          line shorter before its figures land than after. */}
      <span className={styles.pressureBuySide}>&nbsp;<span className={styles.pressureReserve}>&nbsp;</span></span>
      <span className={styles.pressureNet}>&nbsp;</span>
      <span className={styles.pressureSellSide}>&nbsp;<span className={styles.pressureReserve}>&nbsp;</span></span>
    </p>
  </div>;
  const counts = "buys" in pressure;
  const buy = counts ? pressure.buys : pressure.bought;
  const sell = counts ? pressure.sells : pressure.sold;
  const bought = (buy / (buy + sell)) * 100;
  const buyShare = Math.round(bought);
  return <div className={styles.pressure} data-listed={listed || undefined}>
    {/*
      * Drawn as two rects on a 100-unit viewBox, not a styled span: the CSP drops a style attribute
      * in the server's HTML, so an inline width would leave the bar empty until hydration and then
      * snap. `width` on a rect is a real attribute and arrives with the first paint.
      */}
    <svg className={styles.pressureTrack} viewBox="0 0 100 1" preserveAspectRatio="none" role="img"
      aria-label={`Buying ${buyShare}% of ${counts ? "trades" : "the window's dollars"}, selling ${100 - buyShare}%`}>
      <rect className={styles.pressureBuy} x="0" y="0" width={bought} height="1" />
      <rect className={styles.pressureSell} x={bought} y="0" width={100 - bought} height="1" />
    </svg>
    <p className={styles.pressureRow}>
      <span className={styles.pressureBuySide}>
        {counts ? <b>{tradesText(buy, "buy")}</b> : <>Buying <b>{readableUsd(numberDecimal(buy))}</b></>}
        <span className={styles.pressureWallets}>{walletsText(counts ? null : pressure.buyers)}</span>
      </span>
      <PressureSummary pressure={pressure} />
      <span className={styles.pressureSellSide}>
        <span className={styles.pressureWallets}>{walletsText(counts ? null : pressure.sellers)}</span>
        {counts ? <b>{tradesText(sell, "sell")}</b> : <><b>{readableUsd(numberDecimal(sell))}</b> Selling</>}
      </span>
    </p>
    {!counts && <UnpricedTrades pressure={pressure} />}
  </div>;
}

import { RISK_WORD, type RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";

export type CheckState = RiskState;

function CurveChecks({ curve, coinType }: Readonly<{ curve: NonNullable<CheckStats["curve"]>; coinType?: string }>) {
  const { burns, allocations, caps, quote } = curve;
  const amount = (key: "raised" | "target") => {
    const full = curve.exact?.[key];
    return full && full !== curve[key] ? <Explained note={`${full} ${quote}`}>{curve[key]}</Explained> : curve[key];
  };
  return <div className={styles.curveChecks}>
    <CurveSplit key={coinType} coinType={coinType} curve={curve}>
      {caps && <>
        <h3>Est. market cap · USD</h3>
        <dl className={styles.curveFacts}>
          <div><dt>Before graduation</dt><dd>{caps.end}</dd></div>
          <div><dt>Pool opens</dt><dd>{caps.open}</dd></div>
        </dl>
      </>}
      <h3>Fundraising · {quote}</h3>
      <dl className={styles.curveAmounts}>
        <div><dt>Raised</dt><dd>{amount("raised")}</dd></div>
        <div><dt>Goal</dt><dd>{amount("target")}</dd></div>
      </dl>
      {curve.remaining && <p className={styles.curveRemaining}>{curve.remaining} {quote} left to raise</p>}
      {burns.length > 0 && <dl className={styles.curveFacts}>
        {burns.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
      </dl>}
      {curve.start && <p className={styles.curveComparison} data-state={curve.start.state}>
        <Explained note={`${curve.exact?.virtual ?? curve.virtual} ${quote} sets the starting price. It doesn’t count toward the goal.`}>Starting price</Explained>
        <strong>{curve.start.value}</strong>
      </p>}
      {allocations.length > 0 && <table aria-label="Planned allocation">
        <thead><tr><th>Destination</th><th>Supply</th><th>Funds raised</th></tr></thead>
        <tbody>{allocations.map(({ id, name, address, tokens, quote: share, vested }) =>
          <tr key={id}><th scope="row">{address
            ? <RecipientAddress address={address} label={name === "Dev" || name === "Launcher" ? name : undefined} />
            : name}{vested && " · vested"}</th><td>{tokens}</td><td>{share}</td></tr>)}</tbody>
      </table>}
      {curve.incomplete && <p>Some launch terms are unavailable.</p>}
    </CurveSplit>
  </div>;
}

/**
 * The checks panel: the shares that decide whether a coin is worth the risk, and one word for all
 * of them.
 *
 * Every figure comes from `coinStatsOf`, the builder Home's own rows use, so a share reads the same
 * here as it does on the board a visitor just came from, down to the "old" marker when the feed is
 * behind and the sentence a screen reader hears. The verdict (`coinChecks`) is the worst state among
 * the checks that have a figure.
 *
 * Top 10 leads across the panel with a bar of the supply under it, so how much the biggest wallets
 * hold reads before anything else.
 */
export function ChecksPanel({ stats, coinType, linked }: Readonly<{
  stats: CheckStats;
  /** The coin whose buyers new to Blast the last row reads; without it that row is not drawn. */
  coinType?: string;
  /**
   * The possibly-linked read (`useCheckLinks`), whose band counts toward the verdict once it has a
   * figure. While it is in flight the verdict waits, so it never shows OK and then turns to Risk.
   */
  linked?: Readonly<{ read: LinksRead; rowRef: Ref<HTMLElement>; units: LinkedUnits; open?: boolean; onOpenChange?: (open: boolean) => void }>;
}>) {
  // New to Blast polls while the rows are in view, not only its own row: it draws no row once its
  // read answers without a figure, and a row that is gone would never come back into view.
  const [rowsRef, rowsVisible] = useInView<HTMLDListElement>();
  const read = linked && withFewHolders(linked.read, !!stats.holders);
  const { checks, level } = judgedChecks(stats, read && linkedCheckState(read));
  if (!checks) return null;
  // The linked read polls while the card is in view, not only its row: a failed or uncovered read
  // draws no row, and a row that never mounts would never come into view to ask again.
  return <section ref={linked?.rowRef} className={clsx(styles.card, styles.checks)} data-coin-surface="" aria-labelledby="coin-checks">
    <h2 id="coin-checks" className={styles.riskTitle} data-state={level ?? undefined}>
      {level ? RISK_WORD[level] + " risk" : "Risk"}
    </h2>
    {checks.curve && <CurveChecks curve={checks.curve} coinType={coinType} />}
    <dl ref={rowsRef} className={styles.checkRows}>
      {checks.rows.map(({ key, stat, state }) => <div key={key} data-state={state ?? "none"} data-check={key}>
        <dt><CheckName name={checkLabel(key, stat)} note={checkNote(key, stat)} /></dt>
        {/* Every row here has a figure: `coinChecks` leaves out a check nobody could answer. */}
        <dd><CheckValue text={stat.text} /><span className={styles.said}>{stat.say}</span></dd>
        {key === "top10" && <dd className={styles.supplyCell}>
          <SupplyBar bps={stat.value} wider={stats.top25?.value} state={state} />
          {stats.top25 && <Top25 stat={stats.top25} />}
        </dd>}
      </div>)}
      {linked && read && <LinkedCheckRow read={read} units={linked.units} open={linked.open} onOpenChange={linked.onOpenChange} />}
      {coinType && <BuyerCheck coinType={coinType} visible={rowsVisible} />}
    </dl>
  </section>;
}

/**
 * A row's figure. A two-part figure ("Holds 34.8% · sold") breaks only at its dot, so a narrow
 * phone puts the second part on a line of its own, without the dot, rather than cutting a number in two.
 */
function CheckValue({ text }: Readonly<{ text: string }>) {
  const parts = text.split(" \u00b7 ");
  if (parts.length === 1) return text;
  // "sold 100% of buy" may also break before "of buy": one unbreakable run overflows a half-width cell at 320.
  return <span className={styles.checkParts}>{parts.map((part, i) => {
    const [figure, ...basis] = part.split(" of ");
    return <Fragment key={part}>{i > 0 && " "}<span>
      {i > 0 && <><span className={styles.checkDot}>{"\u00b7"}</span>{" "}</>}
      <span className={styles.checkPart}>{figure}</span>
      {basis.length > 0 && <> <span className={styles.checkPart}>of {basis.join(" of ")}</span></>}
    </span></Fragment>;
  })}</span>;
}

/** The Top 25 share under Top 10's bar. A read that has no figure yet keeps the line with a dash. */
function Top25({ stat }: Readonly<{ stat: CoinStat }>) {
  return <p className={styles.top25} data-top25="" title={stat.none ? stat.say : undefined}>
    <span aria-hidden="true">Top 25</span>
    <span aria-hidden="true">{stat.none ? NO_VALUE : stat.text}</span>
    <span className={styles.said}>{stat.say}</span>
  </p>;
}

// The same order drives the tab strip, keyboard navigation and panels. Omit unavailable sections.
const ACTIVITY_NAMES = { trades: "Trades", top: "Top traders", holders: "Holders", posts: "Theses", vestings: "Vestings" };
export type ActivityTab = keyof typeof ACTIVITY_NAMES;
const ACTIVITY_TABS = (Object.keys(ACTIVITY_NAMES) as ActivityTab[]).map(key => [key, ACTIVITY_NAMES[key]] as const);

type HolderMap = Readonly<{
  coinType: string; expected: ExpectedDeployment | null; units: LinkedUnits; dev: string | null;
}>;

/** Holders stays mounted across tab changes. Keep the chosen view, but stop map reads while away. */
function HoldersWithMap({ coinType, expected, units, dev, active, location: { arrival, show }, children }: HolderMap & Readonly<{
  active: boolean; location: ReturnType<typeof useMapLocation>; children: ReactNode;
}>) {
  // List or Map as pressed since the reader arrived. Back or Forward to another address lets that one decide again.
  const [chosen, setChosen] = useState<Readonly<{ visit: number; view: HoldersView }> | null>(null);
  const own = chosen?.visit === arrival.id ? chosen.view : null;
  const view = own ?? (arrival.view ? "map" : "list");
  const shown = active && view === "map";
  const read = useCoinLinks(coinType, expected, shown, dev, shown);
  const counting = useCountingHolders(coinType, shown && !read.links && (!read.pending || read.retrying === true));
  // A shared map sits under the chart, so its link goes to it once. After List or Map is pressed the page is the reader's.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (arrival.view && arrival.link) top.current?.scrollIntoView({ block: "start" }); }, [arrival]);
  function choose(next: HoldersView) {
    setChosen({ visit: arrival.id, view: next });
    show(next === "map" ? WHOLE_MAP : null);
  }
  return <HoldersMapSwitch ref={top} view={view} onView={choose} read={read} units={units} counting={counting} arrival={own ? { id: arrival.id, view: null } : arrival} onShown={show}
    activity={shown && expected && read.links?.coin === coinType && read.links.balanceHistory !== "snapshot" && !read.failed
      ? <GroupVisits links={read.links} expected={expected} units={units} /> : null}
    balances={shown ? <CurrentMap key={coinType} coinType={coinType} units={units} /> : null}>{children}</HoldersMapSwitch>;
}

/**
 * Keep the Trades feed running for the chart while other tabs are visible.
 * Defer holder lookups, rankings and the Theses signing provider until requested.
 * Keep visited lists mounted so tab changes preserve filters and reading position.
 * Map links and a saved tab for this visit take precedence over the initial tab.
 */
export function CoinTradingActivity({ trades, holders, holderMap, posts, top, vestings, holderSummary, counted, counts: given, defaultTab, visitKey = null, visit, coin = false, lazy = false }: Readonly<{
  /** What the tabs count: the coin, and where its older theses are. */
  counted?: Readonly<{ coinType: string | null; older: OlderTheses }>;
  /** The numbers themselves, for a sample with no reads behind it. */
  counts?: Readonly<Partial<Record<ActivityTab, string>>>;
  visitKey?: string | null;
  visit?: ListVisit<ActivityTab>;
  vestings?: ReactNode;
  holderMap?: HolderMap;
  holderSummary?: (open: () => void, holders: ReactNode) => ReactNode;
  trades: ReactNode; holders: ReactNode; posts?: ReactNode; top?: ReactNode; defaultTab: ActivityTab; coin?: boolean; lazy?: boolean;
}>) {
  const [tab, setTab] = useState<ActivityTab>(defaultTab);
  const inspection = useInspection();
  const request = inspection?.request ?? 0;
  const [handled, setHandled] = useState(0);
  const id = useId();
  const read = useActivityCounts(counted?.coinType ?? null, counted?.older);
  const counts = given ?? (counted && read);
  const [visited, setVisited] = useState(() => new Set([defaultTab]));
  const location = useMapLocation();
  const { arrival } = location;
  const [arrived, setArrived] = useState(0);
  const mapNamed = Boolean(arrival.view && holderMap);
  function activate(key: ActivityTab) {
    if (coin) setVisited(previous => previous.has(key) ? previous : new Set(previous).add(key));
    setTab(key);
  }
  // An address that names a map opens the tab the map is in, whichever tab the page opens on.
  if (arrival.id !== arrived) {
    setArrived(arrival.id);
    if (mapNamed) activate("holders");
  }
  function select(key: ActivityTab) {
    activate(key);
    if (holderMap) location.front(key === "holders");
    if (visitKey) saveListContent(visitKey, key);
  }
  // Beside the chart the trades are always in view, so the table keeps its own tab.
  const side = useContext(CoinTradesSide);
  const beside = side?.beside === true && side.slot !== null;
  if (request !== handled) {
    setHandled(request);
    if (!beside) activate("trades");
  }
  const lastJump = useRef(0);
  useEffect(() => {
    if (!request || lastJump.current === request) return;
    lastJump.current = request;
    if (beside) return;
    if (holderMap) location.front(false);
    if (visitKey) saveListContent(visitKey, "trades");
  }, [request, visitKey, holderMap, location, beside]);
  function showVestings() {
    select("vestings");
    document.getElementById(id + "-vestings")?.focus({ preventScroll: true });
  }
  const panels = {
    holders: holderMap ? <HoldersWithMap {...holderMap} active={tab === "holders"} location={location}>{holders}</HoldersWithMap> : holders,
    posts, top, vestings,
    trades: <TradeListRequested value={!coin || visited.has("trades")}>{trades}</TradeListRequested>,
  };
  const tabs = ACTIVITY_TABS.filter(([key]) => key === "trades" ? !beside : panels[key] != null);
  const open = tabs.some(([key]) => key === tab) ? tab : tabs[0]?.[0];
  // The tab the address asked for is this visit's choice, saved before the last one or the route's default is put back.
  useLayoutEffect(() => {
    if (mapNamed && visitKey) saveListContent(visitKey, "holders");
  }, [arrival, mapNamed, visitKey]);
  // Keep the tab through a remount or reload of this visit. A new entry uses the route default.
  useListContent(visitKey, tab, saved => {
    if (tabs.some(([key]) => key === saved)) activate(saved);
  }, { visit });
  const mounted = (key: ActivityTab) => (coin ? visited.has(key) || open === key : open === key)
    || !(lazy || key === "vestings" || key === "posts" || key === "top" || (coin && key === "holders"));
  return <>
    {beside && createPortal(<TradesBeside>{panels.trades}</TradesBeside>, side.slot!)}
    {open && <section className={styles.card} aria-label="Trading activity" data-coin-surface={coin ? "" : undefined}>
      <div className={styles.activityHead}>
        <div className={styles.activityNavigation}>
          <UnderlineTabs<ActivityTab> label="Trading activity" className={clsx(styles.activityTabs, vestings && styles.vestingTabs)} instant panelGroup={id}
            tabs={tabs.map(([key]) => key)} names={ACTIVITY_NAMES} tab={open} counts={counts} onTab={select} />
        </div>
        {open === "trades" && <MoveTrades />}
        <TradeFilters active={open === "trades"} />
      </div>
      {tabs.map(([key]) => <div className={styles.activityPanel} tabIndex={0} data-activity-panel={key} key={key} hidden={open !== key} id={`${id}-${key}-panel`} role="tabpanel" aria-labelledby={`${id}-${key}`}>
        {open === "trades" && key === "trades" && !holders && holderSummary?.(showVestings, null)}
        {mounted(key) && <Activity mode={open === key || key === "trades" || key === "holders" ? "visible" : "hidden"}><SectionBoundary subject={key}>
          {key === "holders" && holderSummary ? holderSummary(showVestings, panels.holders) : panels[key]}
        </SectionBoundary></Activity>}
      </div>)}
      {coin && <TableEdge />}
    </section>}
  </>;
}

/** Drags the table's lower edge; the height is the page's, for every tab. */
function TableEdge() {
  const { tableHeight } = useShellPrefs();
  return <ResizeEdge className={styles.tableEdge} label="Resize the table" edge="bottom" size={tableHeight} limits={TABLE_LIMITS.tableHeight}
    panel={() => document.querySelector("[data-activity-panel]:not([hidden], [data-beside])")}
    onDrag={size => previewTableSize("tableHeight", size)} onSize={size => setShellPref("tableHeight", size)} />;
}

/** The trades in a list of their own beside the chart. */
function TradesBeside({ children }: Readonly<{ children: ReactNode }>) {
  const { tradesWidth } = useShellPrefs();
  const list = useRef<HTMLElement>(null);
  return <section ref={list} className={styles.tradesSide} aria-label="Trades">
    <ResizeEdge label="Resize the trades" edge="start" size={tradesWidth} limits={TABLE_LIMITS.tradesWidth} panel={() => list.current}
      onDrag={size => previewTableSize("tradesWidth", size)} onSize={size => setShellPref("tradesWidth", size)} />
    <div className={styles.tradesSideHead}><h2>Trades</h2><MoveTrades /></div>
    <TradeFilters active narrow />
    <div className={styles.activityPanel} tabIndex={0} role="region" aria-label="Trades list" data-activity-panel="trades" data-beside="">
      <SectionBoundary subject="trades">{children}</SectionBoundary>
    </div>
  </section>;
}

/** Moves the trades beside the chart or back under it. The list opens again in its new place, and so does the focus. */
function MoveTrades() {
  const side = useContext(CoinTradesSide);
  if (!side) return null;
  const label = side.beside ? "Move trades under the chart" : "Move trades beside the chart";
  return <IconButton size="sm" data-move-trades="" aria-label={label} title={label} onClick={() => {
    side.move(!side.beside);
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-move-trades]")?.focus({ preventScroll: true }));
  }}><PanelRightIcon /></IconButton>;
}

/** A check's name, explained when it states a rule (service wallets left out). */
function CheckName({ name, note }: Readonly<{ name: string; note: string | undefined }>) {
  return note ? <Explained note={note}>{name}</Explained> : name;
}

