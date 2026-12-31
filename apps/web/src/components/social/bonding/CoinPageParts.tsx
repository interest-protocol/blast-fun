"use client";

import { modalOpen } from "#web/components/ui-libraries/modal-focus.ts";
import { useInspection } from "#web/components/launchpad/activity/trade-view.ts";
import { useActivityCounts, type OlderTheses } from "./activity-counts.ts";
import { TradeFilters } from "#web/components/launchpad/activity/TradeFilters.tsx";
import clsx from "clsx";
import { createPortal } from "react-dom";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ChartCandlesIcon, PanelRightIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { ResizeEdge } from "#web/components/blast-ui/kit/ResizeEdge.tsx";
import { TABLE_LIMITS } from "#web/components/blast-ui/prefs.ts";
import { useCutTabs } from "#web/components/blast-ui/blocks/coin/tab-gap.ts";
import { CoinTableDock } from "#web/components/blast-ui/blocks/coin/table-dock.ts";
import { CoinTradesSide } from "#web/components/blast-ui/blocks/coin/trades-side.ts";
import { previewTableSize, setShellPref, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { Activity, Fragment, useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { HolderGroups, holderGroups } from "#web/components/blast-ui/blocks/coin/holder-groups.ts";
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
import { readableUsd } from "#web/lib/market-format.ts";
import { checkLabel, checkNote, judgedChecks, type CheckStats } from "./coin-risk.ts";
import { rowFacts } from "./coin-market-facts.ts";
import { SERVICES_RULE, STAT_WORD, TOP10_NOTE, TOP10_SERVICES_WORD, type CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { SupplyBar } from "#web/components/blast-ui/blocks/coin/SupplyBar.tsx";
import { HoldersMapSwitch, LinkedCheckRow, type HoldersView } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { linkedCheckState, withFewHolders, type LinkedUnits, type LinksRead } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { BuyerCheck } from "./BuyerCheck.tsx";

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

/** The window's buying against its selling, for `CoinFlow`'s dollars. Wallets are null where nobody counted them. */
export type Pressure = Readonly<{ bought: number; sold: number; buyers: number | null; sellers: number | null; unpriced: number; window: string }>;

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
const ACTIVITY_NAMES = { trades: "Trades", top: "Top traders", holders: "Holders", posts: "Theses", vestings: "Vestings", dev: "Dev", you: "You" };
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
  // The list groups its wallets by the answer the Bundle check has already asked for, so an open list adds no read to it.
  const read = useCoinLinks(coinType, expected, active, dev, shown);
  const groups = useMemo(() => holderGroups(read.links), [read.links]);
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
    balances={shown ? <CurrentMap key={coinType} coinType={coinType} units={units} /> : null}><HolderGroups value={groups}>{children}</HolderGroups></HoldersMapSwitch>;
}

/** One arrival by a link to a trade. */
const LINKED = {};

/** Room for as many as most coins have. You stands last, so its orders move nothing. */
const USUAL_COUNTS = { holders: "0,000", posts: "00", vestings: "00" };

/** The lists that ask for their data only once their tab is opened. */
const opensOnRequest = (key: ActivityTab, coin: boolean) => key === "vestings" || key === "posts" || key === "top" || key === "dev" || key === "you" || (coin && key === "holders");

/** Another part of the page asked for the trades: `open` draws them at once, `after` runs once per request. */
function useTradesRequest(open: () => void, after: () => void) {
  const request = useInspection()?.request ?? 0;
  const [handled, setHandled] = useState(0);
  if (request !== handled) {
    setHandled(request);
    // react-doctor-disable-next-line react-doctor/no-prop-callback-in-render -- `open` sets the state of the same component, once per request, so the tab changes in the frame that asked.
    open();
  }
  const answer = useEffectEvent(after);
  useEffect(() => { if (request) answer(); }, [request]);
}

/** Where a phone's table stands and whether it is up. A link to the holders' map, or to one trade, opens it. */
function usePhoneTable(link: object | null) {
  const dock = useContext(CoinTableDock);
  const arrive = dock?.arrive;
  useEffect(() => { if (link) arrive?.(); }, [link, arrive]);
  return { docks: dock !== null, place: dock?.place ?? null, up: dock?.raised === true, raise: dock?.raise, lower: dock?.lower, showChart: dock?.showChart };
}

/** The numbers on the tabs, and the ones whose room is kept until they are known. */
function useCounts(given: Counts | undefined, counted: Counted | undefined) {
  const read = useActivityCounts(counted?.coinType ?? null, counted?.older);
  return { counts: given ?? (counted && read), usual: counted && USUAL_COUNTS };
}
type Counts = Readonly<Partial<Record<ActivityTab, string>>>;
type Counted = Readonly<{ coinType: string | null; older: OlderTheses }>;

/** Where the trades stand while they are beside the chart, else null. */
function useSideSlot(): HTMLElement | null {
  const side = useContext(CoinTradesSide);
  return side?.beside === true ? side.slot : null;
}

/** Every tab's panel under the filters. `mounted`: the tabs whose lists run, also while another is open. */
function ActivityLists({ group, tabs, open, panels, mounted }: Readonly<{
  group: string; tabs: readonly ActivityTab[]; open: ActivityTab | undefined; panels: Readonly<Record<ActivityTab, ReactNode>>; mounted: (key: ActivityTab) => boolean;
}>) {
  return <>
    <TradeFilters active={open === "trades"} />
    {tabs.map(key => <ActivityPanel key={key} name={key} group={group} open={open === key}>
      {open === key || mounted(key) ? panels[key] : undefined}
    </ActivityPanel>)}
  </>;
}

/** The table as a card of the page: its tabs, the open list and the edge that sizes it. */
function ActivityCard({ coin, docks, tabs, trades, children }: Readonly<{ coin: boolean; docks: boolean; tabs: ReactNode; /** Trades are open here, so they can move beside the chart. */ trades: boolean; children: ReactNode }>) {
  return <section className={styles.card} aria-label="Trading activity" data-coin-surface={coin ? "" : undefined} data-docks={docks || undefined}>
    <div className={styles.activityHead}>
      <div className={styles.activityNavigation}>{tabs}</div>
      {trades && <MoveTrades />}
    </div>
    <div className={styles.activityLists} data-activity-lists="">{children}</div>
    {coin && <TableEdge />}
  </section>;
}

/** The open tab, and on a coin's page the ones opened so far: their lists stay. */
function useOpenedTabs(first: ActivityTab, coin: boolean) {
  const [tab, setTab] = useState(first);
  const [visited, setVisited] = useState(() => new Set([first]));
  function activate(key: ActivityTab) {
    if (coin) setVisited(previous => previous.has(key) ? previous : new Set(previous).add(key));
    setTab(key);
  }
  return { tab, visited, activate };
}

/** An address that names a map opens the tab the map is in, whichever tab the page opens on. Null: it names none. */
function useNamedMap({ arrival }: ReturnType<typeof useMapLocation>, has: boolean, visitKey: string | null, open: () => void) {
  const [arrived, setArrived] = useState(0);
  const named = has && arrival.view ? arrival : null;
  if (arrival.id !== arrived) {
    setArrived(arrival.id);
    // react-doctor-disable-next-line react-doctor/no-prop-callback-in-render -- `open` sets the state of the same component, once per arrival.
    if (named) open();
  }
  // It is this visit's choice, saved before the last one or the route's default is put back.
  useLayoutEffect(() => {
    if (named && visitKey) saveListContent(visitKey, "holders");
  }, [named, visitKey]);
  return named;
}

/**
 * Keep the Trades feed running for the chart while other tabs are visible.
 * Defer holder lookups, rankings and the Theses signing provider until requested.
 * Keep visited lists mounted so tab changes preserve filters and reading position.
 * Map links and a saved tab for this visit take precedence over the initial tab.
 */
export function CoinTradingActivity({ trades, holders, holderMap, posts, top, vestings, dev, you, counted, counts: given, defaultTab, visitKey = null, visit, coin = false, lazy = false, linked = false }: Readonly<{
  /** The address names one of the trades, so a phone opens on the table that holds it. */
  linked?: boolean;
  /** What the tabs count: the coin, and where its older theses are. */
  counted?: Counted;
  /** The numbers themselves, for a sample with no reads behind it. */
  counts?: Counts;
  visitKey?: string | null;
  visit?: ListVisit<ActivityTab>;
  vestings?: ReactNode;
  /** What the dev holds, and the other coins they made. Left out while nobody is known to have made the coin. */
  dev?: ReactNode;
  /** The viewer's own position, open orders and trades. */
  you?: ReactNode;
  holderMap?: HolderMap;
  trades: ReactNode; holders: ReactNode; posts?: ReactNode; top?: ReactNode; defaultTab: ActivityTab; coin?: boolean; lazy?: boolean;
}>) {
  const id = useId();
  const { counts, usual } = useCounts(given, counted);
  const { tab, visited, activate } = useOpenedTabs(defaultTab, coin);
  const location = useMapLocation();
  const arrival = useNamedMap(location, holderMap !== undefined, visitKey, () => activate("holders"));
  /** The tab the viewer asked for: a phone's table comes up, the address follows, and this visit keeps it. */
  function bringUp(key: ActivityTab) {
    raise?.();
    if (holderMap) location.front(key === "holders");
    if (visitKey) saveListContent(visitKey, key);
  }
  function select(key: ActivityTab) {
    activate(key);
    bringUp(key);
  }
  const { docks, place, up, raise, lower, showChart } = usePhoneTable(arrival ?? (linked ? LINKED : null));
  // Beside the chart the trades are always in view, so the table keeps its own tab.
  const slot = useSideSlot(), beside = slot !== null;
  useTradesRequest(() => { if (!beside) activate("trades"); }, () => { if (!beside) bringUp("trades"); });
  const panels = {
    holders: holderMap ? <HoldersWithMap {...holderMap} active={tab === "holders"} location={location}>{holders}</HoldersWithMap> : holders,
    posts, top, vestings, dev, you,
    trades: <TradeListRequested value={!coin || visited.has("trades")}>{trades}</TradeListRequested>,
  };
  const tabs = ACTIVITY_TABS.map(([key]) => key).filter(key => key === "trades" ? !beside : panels[key] != null);
  const open = tabs.includes(tab) ? tab : tabs[0];
  // Keep the tab through a remount or reload of this visit. A new entry uses the route default.
  useListContent(visitKey, tab, saved => {
    if (tabs.includes(saved)) activate(saved);
  }, { visit });
  const tabRow = <UnderlineTabs<ActivityTab> label="Trading activity" className={clsx(styles.activityTabs, vestings && styles.vestingTabs)} instant panelGroup={id}
    tabs={tabs} names={ACTIVITY_NAMES} tab={place && !up ? null : open ?? null} counts={counts} usual={usual} onTab={select} />;
  const lists = <ActivityLists group={id} tabs={tabs} open={open} panels={panels} mounted={key => (coin && visited.has(key)) || !(lazy || opensOnRequest(key, coin))} />;
  if (place) return createPortal(<PhoneTable tabs={tabRow} names={tabs.join()} up={up} chart={showChart} close={() => {
    lower?.();
    document.getElementById(id + "-" + open)?.focus({ preventScroll: true });
  }}>{lists}</PhoneTable>, place);
  return <>
    {slot && createPortal(<TradesBeside>{panels.trades}</TradesBeside>, slot)}
    {open && <ActivityCard coin={coin} docks={docks} tabs={tabRow} trades={open === "trades"}>{lists}</ActivityCard>}
  </>;
}

/** One tab's list. Trades and Holders stay live behind another tab. */
function ActivityPanel({ name, group, open, children }: Readonly<{ name: ActivityTab; group: string; open: boolean; children: ReactNode }>) {
  return <div className={styles.activityPanel} tabIndex={0} data-activity-panel={name} hidden={!open} id={`${group}-${name}-panel`} role="tabpanel" aria-labelledby={`${group}-${name}`}>
    {children !== undefined && <Activity mode={open || name === "trades" || name === "holders" ? "visible" : "hidden"}><SectionBoundary subject={name}>{children}</SectionBoundary></Activity>}
  </div>;
}

/** A phone's table: the tabs over Buy and Sell, and the open one's list over the chart, with one button back to it. */
function PhoneTable({ tabs, names, up, chart, close, children }: Readonly<{ tabs: ReactNode; /** Which tabs there are. */ names: string; up: boolean; chart: (() => void) | undefined; close: () => void; children: ReactNode }>) {
  const row = useCutTabs(names);
  return <section aria-label="Trading activity" onKeyDown={event => {
    // A sheet over the table closes first. On a touch screen the focus stays behind it.
    if (event.key !== "Escape" || event.defaultPrevented || !up || modalOpen()) return;
    event.stopPropagation();
    close();
  }}>
    <div className={styles.dockTabs} ref={row}>{tabs}</div>
    <div className={styles.phoneTable} data-coin-table="" data-up={up || undefined} inert={!up}>
      {children}
      <KitButton className={styles.backToChart} size="sm" onClick={chart}><ChartCandlesIcon size={16} />Chart</KitButton>
    </div>
  </section>;
}

/** Drags the table's lower edge; the height is the page's, for every tab. */
function TableEdge() {
  const { tableHeight } = useShellPrefs();
  return <ResizeEdge className={styles.tableEdge} label="Resize the table" edge="bottom" size={tableHeight} limits={TABLE_LIMITS.tableHeight}
    panel={() => document.querySelector("[data-activity-lists]")}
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
  const side = useContext(CoinTradesSide), view = useInspection();
  if (!side) return null;
  const label = side.beside ? "Move trades under the chart" : "Move trades beside the chart";
  return <IconButton size="sm" data-move-trades="" aria-label={label} title={label} onClick={() => {
    side.move(!side.beside);
    // Back under the chart they are the open tab, not one behind the tab that was open there.
    if (side.beside) view?.apply(view.filters, true);
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-move-trades]")?.focus({ preventScroll: true }));
  }}><PanelRightIcon /></IconButton>;
}

/** A check's name, explained when it states a rule (service wallets left out). */
function CheckName({ name, note }: Readonly<{ name: string; note: string | undefined }>) {
  return note ? <Explained note={note}>{name}</Explained> : name;
}

