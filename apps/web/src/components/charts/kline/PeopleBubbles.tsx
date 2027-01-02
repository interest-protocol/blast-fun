"use client";

import { useQuery, type Query } from "@tanstack/react-query";
import { queryKeys } from "#web/lib/query/keys.ts";
import { PortalHost } from "#web/components/ui-libraries/portal.ts";
import { ChartCoin, CreatorMarks, OwnTradeHistory, ShowDevTrades, ShowFollowedTrades, ShowOwnTrades, usePriceScale } from "./chart-coin.ts";
import { MinTrade, clearsMinimum, filterPersonTrades, type MinTradeSize } from "./marker-filter.ts";
import Link from "next/link";
import type { Chart } from "klinecharts";
import type { BaseUIEvent } from "@base-ui/react/types";
import { memo, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { TRADER_PROFILES_LIMIT, type TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import type { SignalStore } from "./signal-store.ts";
import type { DevEvents } from "#web/components/blast-ui/blocks/coin/DevSignals.tsx";
import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { SellReturn } from "#web/components/blast-ui/SellReturn.tsx";
import { Avatar } from "#web/components/blast-ui/Avatar.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { UserIcon } from "#web/components/blast-ui/Icons.tsx";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { subscribeClock } from "#web/components/social/commit/commit-clock.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { dyn } from "#web/components/blast-ui/csp-style.ts";
import { TradeSide } from "#web/components/blast-ui/blocks/coin/TradeSide.tsx";
import { TradeCount } from "./TradeCount.tsx";
import { ConceptCorner, WalletConceptIcon } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import { TraderWallet } from "#web/components/launchpad/activity/TraderWallet.tsx";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { whenReaderChanges } from "#web/components/social/page-reader.ts";
import { askTraderNames, FRESH_TRADE_MS, TRADER_PROFILES_QUERY } from "#web/components/launchpad/activity/trader-profiles.ts";
import { useSure } from "#web/components/launchpad/activity/name-age.ts";
import { WALLET_LABELS } from "#web/components/launchpad/activity/wallet-labels.ts";
import { useLaunchWallet, useWalletSellReturns, useWalletTrades } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { Bar } from "./kline-model.ts";
import { useFirstMarksWait } from "./first-marks.ts";
import { edgePriceBoxes, includeCreatorTrades, isOwnTrade, barPeople, DEV_PIN, devPinTop, pinFloor, layoutBubbles, MOST_MARKS, mousePress, personIdentity, personTrades, bubbleProfile, currentRows, unnamedFaces, namedFaces, dueAgain, rememberNames, rememberProfiles, tradeTotals, tradeUsd, traderKey, type BarSpan, type Bubble, type LegendBox, type NameAnswer, type Person, type PersonTrade, type SeenProfile, type TradeNames } from "./people-bubbles.ts";
import { useOpenTrader, withTrader } from "./use-chart-focus.ts";
import { followedAsks, followedNamed, followedTrader, useAskFollowed, useFollowedNames, useFollowedTraders } from "./followed-traders.ts";
import { useOwnTrader, useWithOwnTrades } from "./own-chart-trades.ts";
import { ChartHeardTrades, ChartTradesFrom, sizedPersonTrades, useRereadAfterGap, useWiderTrades } from "./sized-trades.ts";
import { drawnNameBoxes, edgePriceWidths, type KeyName } from "./level-study.ts";
import { useMobileChartLayout } from "../use-mobile-chart-layout.ts";
import { ChartTouchInspection } from "./chart-inspection.ts";
import { MarkerUnitsContext, tradeFigures } from "./trade-detail.ts";
import styles from "./PeopleBubbles.module.css";

/** Bubble size in px: a face you can tell apart, still narrow enough for neighbouring bars; a little smaller on phones. */
export const BUBBLE_SIZE = 22;
export const PHONE_BUBBLE_SIZE = 18;
const bubbleSize = (plotWidth: number) => plotWidth < 560 ? PHONE_BUBBLE_SIZE : BUBBLE_SIZE;
const NO_PROFILES: ReadonlyMap<string, SeenProfile> = new Map();
const NO_NAMES: TradeNames = new Map();
const NO_EVENTS: DevEvents = [];
const NOT_SIZED = { hidden: false, unsized: false };
const NO_PEOPLE: readonly Person[] = [];
const NO_KEY_NAMES: readonly KeyName[] = [];
/** A card opens over its bubble, away from the price under it. */
const CARD_POSITION = { side: "top", sideOffset: 6, collisionPadding: 12, className: styles.cardLayer } as const;
const EDGE = 12;

/**
 * Where a bubble's card goes: over the bubble, or under it when the sticky top bar would cover it, and beside the menu
 * at the screen's left. The bars change with the screen and with their notices, so they are measured as the card opens.
 */
function useCardPosition() {
  const inspect = useContext(ChartTouchInspection);
  const portal = useContext(PortalHost);
  const [{ top, left }, setBars] = useState({ top: EDGE, left: EDGE });
  const onOpenChange = useCallback((open: boolean) => {
    if (!open) return;
    inspect?.();
    const reach = (bars: string, edge: "bottom" | "right") => portal ? 0
      : Math.max(0, ...Array.from(document.querySelectorAll(bars), bar => bar.getBoundingClientRect()[edge]));
    setBars({ top: reach("[data-shell-desk-header] > header, [data-shell-topbar]", "bottom") + EDGE, left: reach("[data-shell-rail]", "right") + EDGE });
  }, [inspect, portal]);
  const positioner = useMemo(() => ({ ...CARD_POSITION, collisionPadding: { top, right: EDGE, bottom: EDGE, left } }), [top, left]);
  return { positioner, onOpenChange };
}

/** The box the plot and its bubbles share. The bubbles sit beside the plot, not inside its image role. */
export function BubbleStage({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.stage}>{children}</div>;
}

async function loadCreatorTrades(coin: string, signal: AbortSignal) {
  const { fetchCreatorChartTrades } = await import("#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts");
  return fetchCreatorChartTrades(coin, signal);
}

const creatorSignals = (on: boolean, history: Readonly<{ signals?: DevEvents }> | null | undefined) => on ? history?.signals ?? NO_EVENTS : NO_EVENTS;

function useCreatorHistory(coin: string | null) {
  const { data, dataUpdatedAt, isLoading, isStale, refetch } = useQuery({
    queryKey: [...queryKeys.home.all, "creator-trades", coin],
    enabled: !!coin,
    queryFn: ({ signal }) => loadCreatorTrades(coin!, signal),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: 90_000,
    refetchIntervalInBackground: false,
    retry: false,
  }, useAppQueryClient());
  useRereadAfterGap(coin, isStale, refetch);
  // These trades bring the dev's name along: it ends like every other name, and their wallet stays.
  const sure = useSure([dataUpdatedAt])(dataUpdatedAt);
  return { history: data, reading: isLoading, sure };
}

/** Tells whether someone the viewer follows made a trade, by the names answered so far, and asks for the ones still missing once no earlier trade is on its way (`waiting`). */
function useFollowedTrades(following: boolean, wallets: ReturnType<typeof useFollowedTraders>, trades: readonly PersonTrade[], min: MinTradeSize, waiting: boolean) {
  // Nobody is asked about a trade the size filter leaves off.
  const recent = useMemo(() => following ? trades.filter(({ usd, side, labels }) => clearsMinimum({ usd, side, dev: labels.includes("deployer") }, min)) : trades, [following, trades, min]);
  const followed = useFollowedNames(wallets, recent, following);
  const held = useTraderAnswers(following, NO_NAMES, rememberNames);
  const names = useStanding(held);
  const asks = useMemo(() => following && !waiting ? followedAsks(recent, followed, held) : [], [following, waiting, recent, followed, held]);
  useAskFollowed(asks);
  useNamesAgain(following, () => followedNamed(recent, followed, held));
  const isFollowed = useCallback((trade: PersonTrade) => following && followedTrader(trade, followed, names) !== null, [following, followed, names]);
  return { isFollowed, asking: asks.length > 0 };
}

/** The page's own live trades: from its trade list, or heard on the stream where it has none. A page never has both. */
function useTape(on: boolean, deployer: ReturnType<typeof useLaunchWallet>, decimals: number | null, usd: string | null): readonly PersonTrade[] {
  const activity = useWalletTrades();
  const heard = useContext(ChartHeardTrades);
  const pools = useContext(ChartTradesFrom)?.pools;
  return useMemo(() => {
    if (!on) return [];
    if (heard.length) return sizedPersonTrades({ trades: heard }, deployer, pools ?? [], { decimals, usd });
    return personTrades(activity, deployer, decimals, usd);
  }, [on, activity, heard, pools, deployer, decimals, usd]);
}

/** The dev's own trades and events. `dev`: they are on, for a chart that can have them (`launched`). */
function useDevLayer(launched: boolean) {
  const coin = useContext(ChartCoin);
  const showDev = useContext(ShowDevTrades);
  const asked = showDev && launched ? coin : null;
  const { history, reading, sure } = useCreatorHistory(asked);
  return { showDev, dev: !!asked, history, sure, reading, signals: creatorSignals(!!asked, history) };
}

/** Whether the layer a trade belongs to is on: the viewer's own first, then people they follow, the dev, and everyone. */
function layerShown(trade: PersonTrade, mine: boolean, followed: boolean, on: Readonly<{ own: boolean; dev: boolean; all: boolean }>) {
  if (mine) return on.own;
  return followed || (trade.labels.includes("deployer") ? on.dev : on.all);
}

/**
 * The eligible trades: each layer the viewer switched on (every trader, the people they follow, dev trades, their own trades), cut to the
 * size filter. `hidden`: the filter left some off. `unsized`: it kept some whose size nobody knows. `sinceMs`: where
 * the wallet bubbles begin (`useWiderTrades`). `held`: the coin's first marks wait to show at once (`useFirstMarksWait`).
 */
export function useBarPeople(enabled: boolean, bars: readonly Bar[], interval: CandleInterval | undefined, coinTrades: readonly PersonTrade[] | null, quoteDecimals: number | null, quoteUsd: string | null) {
  const deployer = useLaunchWallet();
  const { showDev, dev, history, sure, signals, reading: readingCreator } = useDevLayer(coinTrades === null && !!deployer);
  const followed = useFollowedTraders(useContext(ShowFollowedTrades));
  const following = followed.size > 0;
  const min = useContext(MinTrade).value;
  const { showOwn, own, callsign, mine, inList } = useOwnLayer();
  const wider = enabled || following || inList;
  const open = useOpenTrader();
  const any = wider || mine || dev || open !== null;
  const tape = useTape(any && coinTrades === null, deployer, quoteDecimals, quoteUsd);
  const { trades: wide, sinceMs, waiting } = useWiderTrades(coinTrades ?? tape, min, wider, { decimals: quoteDecimals, usd: quoteUsd });
  const { trades: recent, reading: readingOwn } = useWithOwnTrades(wide, coinTrades !== null, mine);
  const kept = useContext(CreatorMarks);
  const { isFollowed, asking } = useFollowedTrades(following, followed, recent, min, waiting);
  const held = useFirstMarksWait([waiting, readingCreator, readingOwn, asking]);
  const sized = useMemo(() => {
    if (!any) return null;
    const merged = coinTrades ? recent : includeCreatorTrades(recent, history?.trades, deployer, kept, sure);
    const layers = merged.filter(trade => layerShown(trade, isOwnTrade(trade, own, callsign), isFollowed(trade), { own: showOwn, dev: showDev, all: enabled }));
    const marks = filterPersonTrades(layers, min, own, callsign);
    return { ...marks, shown: withTrader(marks.shown, open, merged) };
  }, [any, open, enabled, showDev, showOwn, isFollowed, coinTrades, recent, deployer, history, sure, kept, min, own, callsign]);
  const people = useMemo(() => sized ? barPeople(sized.shown, bars, own, callsign, interval, isFollowed) : NO_PEOPLE, [sized, bars, own, callsign, interval, isFollowed]);
  const { hidden, unsized } = sized ?? NOT_SIZED;
  return { people, signals, hidden, unsized, sinceMs: enabled || following ? sinceMs : null, held, hasMarkers: people.length > 0 || signals.length > 0 };
}

/** The viewer's own trades. A listed coin has no read of one account's trades: its wider list (`inList`) is where their earlier ones are. */
function useOwnLayer() {
  const showOwn = useContext(ShowOwnTrades);
  const { wallets: own, profile } = useOwnTrader();
  const mine = showOwn && own.size > 0;
  return { showOwn, own, callsign: profile?.callsign, mine, inList: !useContext(OwnTradeHistory) && mine };
}

/**
 * The chart shares activity and identity reads with the tape. Launch charts keep up to 200 recent
 * creator trades visible even when the wider Traders overlay is off.
 */
export function PeopleBubbles({ chart, signalStore, people, signals = NO_EVENTS, keyNames = NO_KEY_NAMES, tagAt = null, priceHeight, interval, allVenues, subscribePriceRange, arriving, topInset = 0, held = false }: Readonly<{
  chart: RefObject<Chart | null>;
  people: readonly Person[];
  signalStore?: SignalStore;
  signals?: DevEvents;
  /** The key levels named at the plot's right edge: no bubble covers one. */
  keyNames?: readonly KeyName[];
  /** The current price's tag, null when the chart shows none: the names stand clear of it, so they move with it. */
  tagAt?: number | null;
  /** The price pane's height: the price scale is built again for it, and the marks with it. */
  priceHeight?: number;
  interval?: CandleInterval;
  allVenues: boolean;
  subscribePriceRange: (listener: () => void) => () => void;
  /** The newest candle as it will stand, while it still moves there. */
  arriving: () => Bar | null;
  /** Px at the top of the price pane that bubbles keep clear of. */
  topInset?: number;
  /** Laid out but not shown yet: their names are asked for meanwhile. */
  held?: boolean;
}>) {
  const known = useTraderAnswers(!allVenues, NO_PROFILES, rememberProfiles);
  const seen = useStanding(known);
  const { profile: ownProfile } = useOwnTrader();
  const layer = useRef<HTMLDivElement>(null);
  const hydrated = useHydrated();
  const { bubbles, size, pins } = useBubbleLayout(chart, layer, people, topInset, subscribePriceRange, arriving, signals, keyNames, tagAt, priceHeight, interval, signalStore);

  const profile = useCallback((person: Person) => {
    if (allVenues && person.address !== null) return null;
    return bubbleProfile(person, seen, ownProfile);
  }, [allVenues, ownProfile, seen]);
  const { askNames, listed } = useFaceNames(bubbles, seen, !allVenues);
  // Whoever leads a mark shows a face. The others in it are seen in its open card only.
  useNamesAgain(!allVenues, () => namedFaces([...bubbles.map(({ people }) => people[0]!), ...listed()], known));
  return <div ref={layer} className={styles.layer} data-held={held || undefined}>
    {/* Each dev event's pin sits on its candle's column at the foot of the plot; the list is the legend over the floor's left. */}
    {pins.map(pin => <span key={pin.x} className={styles.devPin} aria-hidden="true"
      style={hydrated ? { left: pin.x, top: pin.y } : undefined}>{pin.vest ? <WalletConceptIcon concept="vested" /> : "↗"}</span>)}
    {bubbles.map((bubble) => <TraderMark key={bubble.key} bubble={bubble} current={people} size={size} profile={profile} askNames={askNames} allVenues={allVenues} />)}
  </div>;
}

/**
 * What `remember` makes of every answer the trade list's lookup has had this visit. The list asks about its newest
 * trades and those scrolled into view, so names build up, and a wallet has one name on the chart and in the list.
 */
function useTraderAnswers<Known>(enabled: boolean, nothing: Known, remember: (known: Known, answers: readonly NameAnswer[]) => Known): Known {
  const client = useAppQueryClient();
  const [known, setKnown] = useState(nothing);
  useEffect(() => {
    if (!enabled) return;
    const cache = client.getQueryCache();
    const read = (queries: readonly Query[]) => setKnown((held) => remember(held, queries.map(({ state }) => state).sort((a, b) => a.dataUpdatedAt - b.dataUpdatedAt)));
    read(cache.findAll({ queryKey: [TRADER_PROFILES_QUERY] }));
    // Who somebody is was said to the reader who asked: another one starts with no names.
    const stopReader = whenReaderChanges(() => setKnown(nothing));
    const stop = cache.subscribe((event) => {
      // Only an answer says anything new: a read that starts or fails still carries the one before, which a later answer may have taken back.
      if (event.type === "updated" && event.action.type === "success" && event.query.queryKey[0] === TRADER_PROFILES_QUERY) read([event.query]);
    });
    return () => { stop(); stopReader(); };
  }, [client, enabled, nothing, remember]);
  return known;
}

/** Of the names `held`, those the server gave or confirmed in the last six minutes. The rest go back to the wallet's address. */
function useStanding<Name extends Readonly<{ readMs: number }>>(held: ReadonlyMap<string, Name>): ReadonlyMap<string, Name> {
  const names = [...held];
  const sure = useSure(names.map(([, { readMs }]) => readMs));
  return names.every(([, { readMs }]) => sure(readMs)) ? held : new Map(names.filter(([, { readMs }]) => sure(readMs)));
}

/** Asks for the names on screen again before they end, and still when they have. Nothing is asked while the tab is hidden. */
function useNamesAgain(enabled: boolean, shown: () => Parameters<typeof dueAgain>[0]) {
  const client = useAppQueryClient();
  const again = useEffectEvent(() => {
    const due = dueAgain(shown(), Date.now());
    if (due.length) askTraderNames(client, due, true);
  });
  useEffect(() => enabled ? subscribeClock(() => again()) : undefined, [enabled]);
}

/** The view must stand this long before its faces are asked for: a pan, a zoom or a burst of trades asks for nothing. */
const STILL_MS = 300;

/**
 * Asks who the faces in view are, once the view stands still. `askNames` asks for the traders in a card that stays open, and
 * for nobody once it closed; `listed` are those traders.
 */
function useFaceNames(bubbles: readonly Bubble[], seen: ReadonlyMap<string, SeenProfile>, enabled: boolean) {
  const client = useAppQueryClient();
  const latest = useRef({ bubbles, seen });
  const [reader, setReader] = useState(0);
  useEffect(() => whenReaderChanges(() => setReader(count => count + 1)), []);
  useEffect(() => { latest.current = { bubbles, seen }; });
  // A trade that joins a mark in place leaves the view as it was: a busy coin still gets its names.
  const view = enabled ? bubbles.map(({ key, x }) => `${key}@${Math.round(x)}`).join() : "";
  useEffect(() => {
    if (!view) return;
    const timer = setTimeout(() => {
      const { bubbles, seen } = latest.current;
      const old = Date.now() - FRESH_TRADE_MS;
      askTraderNames(client, unnamedFaces(bubbles.map(({ people }) => people[0]!), seen).filter(({ timestampMs }) => timestampMs <= old).slice(0, TRADER_PROFILES_LIMIT));
    }, STILL_MS);
    return () => clearTimeout(timer);
  }, [client, view, reader]);
  const card = useRef<readonly Person[]>(NO_PEOPLE);
  const askNames = useCallback((people: readonly Person[]) => {
    card.current = people;
    if (enabled) askTraderNames(client, unnamedFaces(people, latest.current.seen).slice(0, TRADER_PROFILES_LIMIT));
  }, [client, enabled]);
  const listed = useCallback(() => card.current, []);
  return { askNames, listed };
}

/**
 * Bubble positions, recomputed once a frame at most while the chart scrolls, zooms,
 * resizes, gets new bars, or has its price axis dragged (KLineCharts reports no
 * action for that, so a drag over the plot counts).
 */
/** The chart's legend, if shown, in the layer's px (the price pane's): watched, so a wider legend lifts its pins again. */
function legendBox(layer: HTMLElement | null, resize: ResizeObserver): LegendBox | null {
  const legend = layer?.parentElement?.querySelector<HTMLElement>("[data-chart-legend]");
  if (!layer || !legend) return null;
  resize.observe(legend);
  const box = legend.getBoundingClientRect(), origin = layer.getBoundingClientRect();
  return { right: box.right - origin.left, top: box.top - origin.top };
}

function useBubbleLayout(chart: RefObject<Chart | null>, layer: RefObject<HTMLElement | null>, people: readonly Person[], topInset: number, subscribePriceRange: (listener: () => void) => () => void, arriving: () => Bar | null, signals: DevEvents, keyNames: readonly KeyName[], tagAt: number | null, priceHeight: number | undefined, interval?: CandleInterval, signalStore?: SignalStore) {
  const touch = useMobileChartLayout();
  const [layout, setLayout] = useState<{ bubbles: readonly Bubble[]; size: number; pins: { x: number; y: number; vest: boolean }[] }>({ bubbles: [], size: BUBBLE_SIZE, pins: [] });
  // Another scale moves every price while the candles in view stay the same.
  const scale = usePriceScale();
  const latest = useRef({ people, topInset, signals, keyNames, interval });
  const schedule = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    let frame = 0;
    let current: Chart | null = null;
    const request = () => { if (!frame) frame = requestAnimationFrame(place); };
    const resize = new ResizeObserver(request);
    const place = () => {
      frame = 0;
      const size = current?.getSize("candle_pane", "main");
      if (!current || !size) return;
      const target = current;
      const bubble = bubbleSize(size.width);
      const { people, topInset, signals, keyNames, interval } = latest.current;
      // One conversion for every person's bar, read back by position.
      const spans = barSpans(target, people.map(({ bar, high, low }) => ({ timestamp: bar, high, low })));
      const at = new Map(people.map((person, index) => [person, spans[index] ?? null]));
      // Never snap a non-trade event across a compressed gap.
      const pinMap = new Map<number, { span: BarSpan; vest: boolean }>();
      const inView = barsInView(target, arriving());
      const visible = barSpans(target, inView).filter((span) => span !== null);
      if (interval && signals.length) {
        const points = barSpans(target, inView);
        const positions = new Map(inView.map((bar, i) => [bar.timestamp, points[i]]));
        for (const signal of signals) {
          const span = positions.get(candleBucketStart(interval, signal.timestamp_ms));
          if (span && span.x >= 0 && span.x < size.width) pinMap.set(span.x, { span, vest: signal.kind === "vest" || !!pinMap.get(span.x)?.vest });
        }
      }
      // On the price pane's floor, over the faint volume; lifted over candles that reach the floor, and over the
      // legend on the floor's left, or left off.
      const halfBar = target.getBarSpace().halfGapBar;
      const legend = legendBox(layer.current, resize);
      const pins = [...pinMap.values()].flatMap(({ span, vest }) => {
        const y = devPinTop(visible, span.x, pinFloor(legend, span.x, size.height), topInset, halfBar);
        return y === null ? [] : [{ x: span.x, y, vest }];
      });
      // A lifted pin sits where a bubble over the candle would: the bubbles keep clear of it as of a signal mark.
      const floor = size.height - DEV_PIN - 4;
      const marks = (floored: boolean) => pins.filter(pin => (pin.y === floor) === floored).map(pin => ({ x: pin.x, y: pin.y + DEV_PIN / 2, hit: DEV_PIN }));
      const taken = [...signalStore?.getSnapshot() ?? [], ...marks(false)];
      const pixel = (value: number) => [target.convertToPixel([{ value }], { paneId: "candle_pane" })].flat()[0]?.y ?? 0;
      setLayout({ pins, size: bubble, bubbles: layoutBubbles(people, (person) => at.get(person) ?? null, size.width, size.height, touch ? 44 : bubble, { faceSize: bubble, topInset, most: touch || bubble < BUBBLE_SIZE ? MOST_MARKS.narrow : MOST_MARKS.wide,
        spans: visible, pins: taken, floorPins: marks(true), prices: edgePrices(target, arriving(), size.width), names: [...drawnNameBoxes(target, keyNames, pixel, size), ...interval === "1s" ? liveLane(target, bubble, size) : [], ...legend ? [{ left: 0, right: legend.right, top: legend.top, bottom: size.height }] : []], halfBar }) });
    };
    // A drag that starts on the chart keeps following the pointer outside it, as the chart does.
    const move = () => request();
    const release = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
      request();
    };
    const press = () => {
      document.addEventListener("pointermove", move, { passive: true });
      document.addEventListener("pointerup", release);
      document.addEventListener("pointercancel", release);
    };
    schedule.current = request;
    const unsubscribePriceRange = subscribePriceRange(request);
    const unsubscribeSignals = signalStore?.subscribe(request);
    const actions = ["onVisibleRangeChange", "onZoom", "onScroll", "onPaneDrag"] as const;
    const stage = layer.current?.parentElement;
    stage?.addEventListener("pointerdown", press);
    // A double-click on the price axis resets its scale without any chart action.
    stage?.addEventListener("dblclick", request);
    // The chart is created in the parent's effect, which runs after this one; give up after about ten seconds.
    let tries = 600;
    let attach = requestAnimationFrame(function find() {
      current = chart.current;
      if (!current) { if (--tries > 0) attach = requestAnimationFrame(find); return; }
      for (const action of actions) current.subscribeAction(action, request);
      // The candle pane shrinks when an indicator pane opens, without the plot resizing.
      const pane = current.getDom("candle_pane", "main");
      if (pane) resize.observe(pane);
      request();
    });
    if (layer.current) resize.observe(layer.current);
    return () => {
      cancelAnimationFrame(attach);
      cancelAnimationFrame(frame);
      resize.disconnect();
      unsubscribePriceRange();
      unsubscribeSignals?.();
      stage?.removeEventListener("pointerdown", press);
      stage?.removeEventListener("dblclick", request);
      release();
      for (const action of actions) current?.unsubscribeAction(action, request);
      schedule.current = () => {};
    };
  }, [chart, layer, subscribePriceRange, arriving, signalStore, touch]);
  useEffect(() => {
    latest.current = { people, topInset, signals, keyNames, interval };
    // Wait a frame so the chart has drawn the new bars and axis first.
    schedule.current();
  }, [people, topInset, signals, keyNames, tagAt, priceHeight, interval, scale]);
  return layout;
}

type PricedBar = Readonly<{ timestamp: number; high: number; low: number }>;

/** Each bar's x and the y of the top and bottom of what is drawn for it (its high and low), in px over the price pane; null where the chart can't place it. */
function barSpans(chart: Chart, bars: readonly PricedBar[]): (BarSpan | null)[] {
  const points = chart.convertToPixel(bars.flatMap(({ timestamp, high, low }) => [{ timestamp, value: high }, { timestamp, value: low }]), { paneId: "candle_pane" });
  return bars.map((_, index) => {
    const top = Array.isArray(points) ? points[index * 2] : undefined, bottom = Array.isArray(points) ? points[index * 2 + 1] : undefined;
    return top?.x === undefined || top.y === undefined || bottom?.y === undefined ? null : { x: top.x, top: top.y, bottom: bottom.y };
  });
}

/** The bars in view and one past each edge, the newest as it will stand: a mark placed by a candle still on its way would be covered when it arrives. */
function barsInView(chart: Chart, arriving: Bar | null): readonly PricedBar[] {
  const { realFrom, realTo } = chart.getVisibleRange();
  return chart.getDataList().slice(Math.max(0, realFrom - 1), Math.max(0, realTo + 1)).map((bar) => bar.timestamp === arriving?.timestamp ? arriving : bar);
}

/** The room past Live's newest candle, where each buy and sell shows as it lands: no mark's dollars run under those. */
function liveLane(chart: Chart, bubble: number, { width, height }: Readonly<{ width: number; height: number }>) {
  const last = chart.getDataList().at(-1);
  const [span] = last ? barSpans(chart, [last]) : [];
  return span ? [{ left: span.x + bubble / 2 + 1, right: width, top: 0, bottom: height }] : [];
}

/** The two prices the chart library writes on the plot. It reads them over `[realFrom, realTo)`, a bar cut by the plot's edge included, and so does this. */
function edgePrices(chart: Chart, arriving: Bar | null, width: number) {
  const { realFrom, realTo } = chart.getVisibleRange();
  const bars = chart.getDataList().slice(Math.max(0, realFrom), Math.max(0, realTo)).map((bar) => bar.timestamp === arriving?.timestamp ? arriving : bar);
  return edgePriceBoxes(barSpans(chart, bars).filter((span) => span !== null), width, edgePriceWidths(chart, bars));
}

/** A trader without a name wears the face of their wallet, whose address the card shows too; without an address, a plain icon. */
function UnnamedFace({ address }: Readonly<{ address: string | null }>) {
  if (address === null) return <span className={styles.anonymous}><UserIcon /></span>;
  return <span className={styles.unnamed}><AvatarBall decorative name={address} /></span>;
}

/** A trader's face with its side's ring, the trades it stands for, and what kind of trader it is. */
function MarkFace({ person, side, who, size, trades }: Readonly<{ person: Person; side: Bubble["side"]; who: ReturnType<typeof personIdentity>; size: number; trades: number }>) {
  const count = trades > 1;
  // The dev's tag wins the corner: it is the one a trader asks about first. A counted mark keeps its face free of the
  // other tags; its card has them.
  const badge = person.labels.includes("deployer") ? "deployer" : count ? undefined : person.labels[0];
  const corner = badge && <ConceptCorner concepts={[badge]} />;
  return <>
    {who.anonymous ? <UnnamedFace address={person.address} />
      : <Avatar accountId={who.callsign} avatarUrl={who.avatarUrl} size={size} />}
    <TradeCount trades={trades} side={side} />
    {corner && (count ? <span className={styles.lowCorner}>{corner}</span> : corner)}
  </>;
}

/** Where a press on one trader leads: their profile, or their wallet in the explorer. */
const traderPage = (who: ReturnType<typeof personIdentity>, explorer: string | undefined) => who.anonymous ? explorer : profilePagePath(who.callsign);

/** The traders an open card lists, null while it is closed. */
function useCardRows(current: readonly Person[], askNames: (people: readonly Person[]) => void) {
  // Keep the wallet under the pointer stable while live trades change the group.
  const [rows, setRows] = useState<readonly Person[] | null>(null);
  const named = rows && currentRows(rows, current);
  if (named !== rows) setRows(named);
  // A pointer on its way over the marks opens cards too: only one that stays open asks.
  useEffect(() => {
    if (!rows) return;
    const timer = setTimeout(() => askNames(rows), STILL_MS);
    return () => {
      clearTimeout(timer);
      askNames(NO_PEOPLE);
    };
  }, [rows, askNames]);
  return [rows, setRows] as const;
}

/** One mark on the chart: one trader's trades, or everyone's who traded close together, under the leading trader's face. */
const TraderMark = memo(function TraderMark({ bubble: { people, side, x, y, dollars }, current, size, profile, askNames, allVenues }: Readonly<{
  bubble: Bubble; current: readonly Person[]; size: number; profile: (person: Person) => TraderProfile | null; askNames: (people: readonly Person[]) => void; allVenues: boolean;
}>) {
  const person = people[0]!;
  const who = personIdentity(person.address, profile(person));
  const alone = people.length === 1;
  const explorer = useWalletExplorer(alone && who.anonymous ? person.address : null);
  const page = useBubblePage(alone ? traderPage(who, explorer?.url) : undefined, who.anonymous);
  const { positioner, onOpenChange } = useCardPosition();
  const [rows, setRows] = useCardRows(current, askNames);
  const totals = tradeTotals(people);
  const hidden = useHidesSize()(people);
  return <>
    <Popover.Root onOpenChange={(open) => {
      onOpenChange(open);
      setRows(open ? people : null);
    }}>
      <Popover.Trigger
        openOnHover
        delay={80}
        nativeButton={false}
        {...page}
        className={styles.bubble}
        data-side={side}
        data-traders={people.length}
        data-own={person.own || undefined}
        data-launcher={person.labels.includes("deployer") || undefined}
        data-anonymous={who.anonymous || undefined}
        aria-label={markLabel(people, side, who.name, hidden)}
        title={explorer?.label}
        {...dyn({ left: x - size / 2, top: y - size / 2, width: size, height: size })}
      >
        <MarkFace person={person} side={side} who={who} size={size} trades={totals.trades} />
      </Popover.Trigger>
      <PopoverSurface positioner={positioner} popup={{ className: alone ? styles.card : `${styles.card} ${styles.groupCard}` }}>
        {(rows?.length ?? people.length) > 1 ? <GroupCard people={rows ?? []} side={side} profile={profile} /> : <>
          <PersonCard person={person} who={who} />
          {allVenues && <TradeScope />}
        </>}
      </PopoverSurface>
    </Popover.Root>
    {dollars && !hidden && <span className={styles.dollars} data-side={side} data-at={dollars.at} aria-hidden="true"
      {...dyn({ left: dollars.left, top: dollars.top, width: dollars.width })}>{dollars.text}</span>}
  </>;
});

/** What a mark says to a screen reader: whose it is, the side, how many traders and trades, the dollars and the time. */
function markLabel(people: readonly Person[], side: Person["side"], name: string, hidden: boolean) {
  const { trades } = tradeTotals(people);
  const whose = [people.some((person) => person.labels.includes("deployer")) && "Dev", people.some((person) => person.own) && "You"];
  const latest = Math.max(...people.map((person) => person.lastMs));
  const alone = people.length === 1;
  return [...whose, sideWord(people, side), !alone && tradersText(people), trades > 1 && tradeCount(trades), sizeText(people, hidden) + (trades > 1 ? " total" : ""),
    tradeTime(latest), alone ? name : `led by ${name}`].filter(Boolean).join(" · ");
}

function sideWord(people: readonly Person[], side: Person["side"]) {
  if (people.some((person) => person.side !== side)) return "Buys and sells";
  return side === "buy" ? "Buy" : "Sell";
}

/** Whether a total stays unsaid: the viewer hides their balances and it holds a trade that is or may be theirs. */
function useHidesSize() {
  const hidesOwn = useHidesOwn();
  return (people: readonly Person[]) => people.some((person) => hidesOwn(traderKey(person)));
}

/** Known dollars, and how many trades have a size nobody knows. */
function sizeText(people: readonly Person[], hidden: boolean) {
  if (hidden) return HIDDEN_AMOUNT;
  const { trades, usd, unsized } = tradeTotals(people);
  if (!unsized) return tradeUsd(usd);
  if (unsized >= trades) return "Unknown size";
  return `${tradeUsd(usd)} and ${unsized} of unknown size`;
}

const tradersText = (people: readonly Person[]) => {
  const traders = new Set(people.map((person) => person.labels.includes("deployer") ? "@launcher" : traderKey(person))).size;
  return traders + (traders === 1 ? " trader" : " traders");
};

/** Never label a combined amount with an individual trade's return. */
function SingleSaleReturn({ person }: Readonly<{ person: Person }>) {
  const returns = useWalletSellReturns();
  const hides = useHidesSize();
  const only = person.trades.length === 1 && !hides([person]) ? person.trades[0] : null;
  return only?.side === "sell" ? <SellReturn value={returns[only.id]} /> : null;
}

/** The card a bubble opens: what it marks, the side, who traded, the size in USD and the quote coin, the cap and the time. */
function PersonCard({ person, who }: Readonly<{ person: Person; who: ReturnType<typeof personIdentity> }>) {
  // Without a name the wallet's own line is the title: the card shows the address once.
  const wallet = who.anonymous && person.address !== null;
  const tag = (person.own || (person.followed && !who.anonymous)) && <span className={styles.you}>{person.own ? "You" : "Following"}</span>;
  return <>
    <p className={styles.cardKind}><span>{personKind(person)}</span> · <TradeSide side={person.side} /></p>
    <Popover.Title className={wallet ? "sr-only" : styles.cardName}>
      {who.anonymous ? <span>{who.name}</span> : <Link href={profilePagePath(who.callsign)}>{who.name}</Link>}
      {!wallet && tag}
    </Popover.Title>
    {person.address !== null && <div className={styles.cardWallet}><TraderWallet address={person.address} named={!who.anonymous} />{wallet && tag}</div>}
    <CardLabels labels={person.labels} />
    <CardFigures person={person} />
    {person.trades.length > 1 && <TradeList person={person} />}
  </>;
}

/** A card's size in USD and the quote coin; for one trade, also the cap and the time. */
function CardFigures({ person }: Readonly<{ person: Person }>) {
  const units = useContext(MarkerUnitsContext);
  const buy = person.side === "buy";
  const count = person.buys + person.sells;
  const only = person.trades.length === 1 ? person.trades[0]! : null;
  const figures = only ? tradeFigures(only.quote, only.meme, only.usd, units) : null;
  const hidden = useHidesSize()([person]);
  return <dl className={styles.cardFigures}>
    <div><dt>{sizeLabel(count, buy)}</dt><dd data-side={person.side}>{sizeText([person], hidden)}{!hidden && figures?.quote && <span className={styles.cardQuote}> · <CoinAmount {...figures.quote} /></span>}<SingleSaleReturn person={person} /></dd></div>
    {figures && <div><dt>Market cap</dt><dd>{figures.cap ?? "Unknown"}</dd></div>}
    {only && <div><dt>Time</dt><dd><time dateTime={new Date(only.timestampMs).toISOString()}>{tradeTime(only.timestampMs)}</time></dd></div>}
  </dl>;
}

function sizeLabel(count: number, buy: boolean) {
  if (count === 1) return buy ? "Bought" : "Sold";
  return `${count} ${buy ? "buys" : "sells"} · total`;
}

/** What a marker marks, first on its card: the dev, the viewer, a tagged wallet, or a trader. */
function personKind(person: Person) {
  if (person.labels.includes("deployer")) return "Dev";
  if (person.own) return "Your trade";
  return person.labels[0] ? WALLET_LABELS[person.labels[0]] : "Trader";
}

function CardLabels({ labels }: Readonly<{ labels: Person["labels"] }>) {
  return <>
    {labels.includes("deployer") && <p className={styles.cardLabels}>Dev trades · Up to 200 recent fills</p>}
    {labels.length > 0 && <p className={styles.cardLabels}>
      {labels.map((label) => <span key={label}><WalletConceptIcon concept={label} /> {WALLET_LABELS[label]}</span>)}
    </p>}
  </>;
}

/**
 * A bubble's link to who the trader is: the profile page, or the wallet on the explorer in a new tab.
 * A mouse click follows it; a tap, a key or a screen reader opens the card, which holds the same links.
 */
function useBubblePage(href: string | undefined, external: boolean) {
  const mouse = useRef(false);
  if (!href) return { render: <span /> };
  return {
    "data-page": "",
    render: external
      ? (props: ComponentProps<"a">) => <a {...props} href={href} rel="noopener noreferrer" target="_blank" />
      : (props: ComponentProps<"a">) => <Link {...props} href={href} prefetch={false} />,
    onPointerDown: (event: PointerEvent) => { mouse.current = mousePress(event); },
    onClick: (event: BaseUIEvent<MouseEvent>) => {
      const followLink = mouse.current && event.detail > 0;
      mouse.current = false;
      if (followLink) event.preventBaseUIHandler();
      else event.preventDefault();
    },
  };
}

const sizeOf = (trade: PersonTrade) => trade.usd === null ? "Unknown size" : tradeUsd(trade.usd);

/** Each trade in the marker, newest first: side, time, size in USD and the quote coin, and the cap. Scrolls when long. */
function TradeList({ person }: Readonly<{ person: Person }>) {
  const { trades } = person;
  const hidden = useHidesSize()([person]);
  const returns = useWalletSellReturns();
  const units = useContext(MarkerUnitsContext);
  return <ol className={styles.cardTrades} aria-label="Trades" tabIndex={scrollable(trades.length)}>
    {trades.map((trade) => {
      const figures = tradeFigures(trade.quote, trade.meme, trade.usd, units);
      return <li key={trade.id}>
        <TradeSide side={trade.side} />
        <time dateTime={new Date(trade.timestampMs).toISOString()}>{tradeTime(trade.timestampMs)}</time>
        {hidden ? <span>{HIDDEN_AMOUNT}</span>
          : <span>{sizeOf(trade)}{figures.quote && <span className={styles.cardQuote}> · <CoinAmount {...figures.quote} /></span>}{trade.side === "sell" && <SellReturn value={returns[trade.id]} />}</span>}
        <span className={styles.cardCap}>{figures.cap ? `MC ${figures.cap}` : "MC unknown"}</span>
      </li>;
    })}
  </ol>;
}

/** The card of a mark several traders share: side, traders, trades and total first, then every trader and trade in it. */
function GroupCard({ people, side, profile }: Readonly<{ people: readonly Person[]; side: Person["side"]; profile: (person: Person) => TraderProfile | null }>) {
  const hides = useHidesSize();
  if (!people.length) return null;
  const word = sideWord(people, side);
  return <>
    <Popover.Title className={styles.cardName}>
      {word === "Buy" || word === "Sell" ? <TradeSide side={side} /> : <span className={styles.groupSide}>{word}</span>}
      <span>{sizeText(people, hides(people))}</span>
    </Popover.Title>
    <p className={styles.scope}>{tradersText(people)} · {tradeCount(tradeTotals(people).trades)}</p>
    <ul className={styles.cardPeople} aria-label="Traders" tabIndex={scrollable(people.reduce((lines, { trades }) => lines + 1 + (trades.length > 1 ? trades.length : 0), 0))}>
      {people.map((person) => ({ person, who: personIdentity(person.address, profile(person)) })).map(({ person, who }) => <li key={person.trades[0]!.id}>
        <div className={styles.groupLine}>
          <div className={styles.groupIdentity}>
            {!who.anonymous && <KitButtonLink className={styles.groupProfile} href={profilePagePath(who.callsign)} prefetch={false} size="xs" variant="text">
              <Avatar accountId={who.callsign} avatarUrl={who.avatarUrl} size={18} />
              <span className={styles.groupProfileName}>{who.name}</span>
            </KitButtonLink>}
            {who.anonymous && <span className={styles.groupFace}><UnnamedFace address={person.address} /></span>}
            {person.own && <span className={styles.you}>You</span>}
            {/* One place for both, so a name that arrives takes no control away from the pointer or the focus. */}
            {person.address !== null && <TraderWallet address={person.address} named={!who.anonymous} />}
          </div>
          <strong className={styles.groupTotal} data-side={person.side}>{sizeText([person], hides([person]))}<SingleSaleReturn person={person} /></strong>
        </div>
        <div className={styles.groupLine}>
          <div className={styles.groupDetails}>
            {((person.followed && !who.anonymous) || person.labels.length > 0) && <span className={styles.cardLabels}>
              {[...person.followed && !person.own && !who.anonymous ? ["Following"] : [], ...person.labels.map(label => WALLET_LABELS[label])].join(" · ")}
            </span>}
            {person.trades.length < 2 && <time dateTime={new Date(person.lastMs).toISOString()}>{tradeTime(person.lastMs)}</time>}
          </div>
          <span className={styles.groupKind}>{person.side === "buy" ? "Bought" : "Sold"}{person.trades.length > 1 ? ` · ${tradeCount(person.trades.length)}` : ""}</span>
        </div>
        {person.trades.length > 1 && <ol className={styles.groupTrades} aria-label="Trades">
          {person.trades.map((trade) => <li key={trade.id}>
            <time dateTime={new Date(trade.timestampMs).toISOString()}>{tradeTime(trade.timestampMs)}</time>
            <span>{hides([person]) ? HIDDEN_AMOUNT : sizeOf(trade)}</span>
          </li>)}
        </ol>}
      </li>)}
    </ul>
  </>;
}

function TradeScope() {
  return <Popover.Description className={styles.scope}>Coin trades across all venues.</Popover.Description>;
}

/** A list past about eight lines scrolls, so the keyboard can reach it; a short one needs no stop. */
const scrollable = (rows: number) => rows > 8 ? 0 : undefined;
const tradeCount = (count: number) => `${count} trades`;
const TRADE_TIME = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const TRADE_DAY_TIME = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** A trade's time in the viewer's zone, as the chart's axis reads; the day too when it isn't today. */
const tradeTime = (ms: number) => (new Date(ms).toDateString() === new Date().toDateString() ? TRADE_TIME : TRADE_DAY_TIME).format(ms);
