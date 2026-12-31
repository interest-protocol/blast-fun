"use client";

import { SHELL_PHONE_QUERY as PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { modalOpen } from "#web/components/ui-libraries/modal-focus.ts";
import { blastModeSwitch } from "#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts";
import { claimCue, lightLane, playCoinCue } from "#web/components/blast-ui/coin-motion.ts";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { BUY_TICKER_MS } from "#web/components/blast-ui/blocks/home/buy-ticker.ts";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type SetStateAction } from "react";

import { atLeastPow10, exactDecimal } from "@blast/core/lib/exact-amount.ts";
import { BALANCE_EVENT_SLOT, compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { ActivityTradeFees } from "@blast/core/modules/live/hint-frames.ts";
import type { MarketTradeCue } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { isVenue, type ActivityVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { listedCoins, coreCoin, indexedPoolCoin, fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import type { TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { solidLarge, solidNativeAmount } from "#web/components/launchpad/activity/solid-event.ts";
import { coinKey, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { recheckFailed } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { tabActivityHints } from "../home/activity-hints.ts";
import type { FreshnessHint } from "../home/feed-freshness.ts";
import { homeCoinKey } from "../coin-home/home-model";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices";
import { useHomeSolid } from "../coin-home/use-home-solid.ts";
import type { HomeListCoin } from "../coin-home/use-home-rank";
import { appHomeQuery } from "./app-home-client";
import { laneBoard, laneStats, liveBoard, MAX_RECENT_TRADES, noteHomeTrade, rowPool, statKey, viewedPools, visibleArrivals, withLegacyPoolMetrics, type Board, type HomeTradeGroup, type HomeTradeSeen } from "./app-home-live";
import { LAUNCHES_WINDOW, liveFigures, memoizeFigures } from "./app-home-model";
import { takeOwnTrade } from "./own-trades.ts";
import { homeTickerCoin } from "./ticker-coin.ts";
import { useHidesOwn, useOwnWallets } from "./use-own-wallets.ts";
import { useHomeLive, type Arrival } from "./use-home-live";
import { useHomeFreshness } from "./use-home-freshness.ts";
import { paidCoins, withPaidCoins } from "./paid-places";
import { homePriceStatus, useStreamWord } from "./use-stream-word";
import { useHomePools } from "./use-home-pools";
import { useTapeNames, wantTapeName } from "../buy-alerts/tape-names";

/**
 * How often a visible tab reads the board again (ours). The lane stream carries each row's live
 * figures, but the row's server-decided fields do not stream: `hot` is a claim about the coin's
 * last five minutes, so without this read the flame would freeze at the moment the tab opened.
 * It also keeps a tab moving while the stream is down or stale, when the read is the one source
 * that still does. The answer is `public, s-maxage=10, stale-while-revalidate=20`, so a tab's
 * extra reads are served by the edge: the origin builds about one answer per window per 10 s
 * per edge region, not one per tab. A failed read keeps the app's own backoff instead of this
 * cadence, so an outage or a 429 is not polled flat every 30 s.
 */
const BOARD_REFRESH_MS = 30_000;
const EMPTY_BOARD: Board = { new: [], graduating: [], graduated: [] };
/** A trade hint older than this is a catch-up, not news: it never pops a row or rolls the ticker (ours). */
const FRESH_TRADE_MS = 60_000;
/** As long as `TradeRise` plays, so a finished one can't replay as new rows mount. */
const TRADE_POP_MS = 1_500;
// Leave time for the shared, staggered tape read (up to 1.8 s before the request starts).
const CURVE_SELL_POP_MS = 3_000;

export { homeTickerCoin } from "./ticker-coin.ts";

type TickerCoin = Pick<AppHomeCoin, "coin_type" | "symbol" | "name" | "icon_url" | "decimals" | "presale_id" | "launch_id">;


/** The indexed markets Home listens to for its ticker alone, wherever the tab is. */
const marketCoins = fromCatalog((): readonly TickerCoin[] => listedCoins().filter((coin) => homeTickerCoin(coin) && indexedPoolCoin(coin.coinType))
  .slice(0, MARKET_STREAM_BUDGET.maxPriceCoinsPerClient)
  .map(({ coinType, symbol, name, decimals, logoUrl }) => ({
    coin_type: coinType, symbol, name, decimals, icon_url: logoUrl, presale_id: null, launch_id: null,
  })));
const marketTypes = fromCatalog(() => marketCoins().map((coin) => coinKey(coin.coin_type)!));

/** The latest real trade the ticker may show: on the board, in a Home list, or in a ticker market. */
export type HomeTickerTrade = Readonly<{
  id: string;
  position?: string;
  coin: TickerCoin;
  side: MarketTradeCue["side"];
  atMs: number;
  venue?: ActivityVenue;
  fees?: ActivityTradeFees & Readonly<{ quoteDecimals: number; quoteSymbol: string }>;
  actor: string | null;
  amount: number;
  pay: string;
  /** What it was worth in dollars, when the trade's own report says. */
  usd?: string | null;
  /** Only seen executed so far: its figures are an estimate, and its committed report replaces them whole. */
  early?: boolean;
  big: boolean;
  expiresAt: number;
}>;
/** A trade with its settled amounts: paid in more than one coin, it has no one amount. */
export type SettledTickerTrade = Omit<HomeTickerTrade, "amount" | "pay"> & Readonly<{ amount: number | undefined; pay: string | undefined }>;

/** What tells one fill from another on the tape: the trade, its side and its coin. */
type HomeTradeIdentity = Pick<HomeTickerTrade, "id" | "side" | "coin">;

/** The two trades are the same fill: the ticker is correcting what it already shows, not rolling to a new trade. */
export function sameHomeTrade(a: HomeTradeIdentity, b: HomeTradeIdentity) {
  return a.id === b.id && a.side === b.side && homeCoinKey(a.coin) === homeCoinKey(b.coin);
}

/**
 * What a trade is worth after another report of it. The indexed fill's figures replace a preliminary report's whole, dollars
 * included, also when it has none, so neither a corrected amount nor an unpriced one keeps the estimate's dollars, and an
 * estimate that comes after it says nothing. Later reports of the same amount only bring their dollars.
 */
function reportedQuote(current: HomeTickerTrade, incoming: HomeTickerTrade): Pick<HomeTickerTrade, "amount" | "pay" | "usd" | "early"> {
  const { amount, pay, usd, early } = current;
  if (early && !incoming.early) return { amount: incoming.amount, pay: incoming.pay, usd: incoming.usd, early: undefined };
  if (incoming.early && !early) return { amount, pay, usd };
  const first = incoming.position !== undefined && !current.position;
  if (incoming.amount !== amount || incoming.pay !== pay) return first ? { amount: incoming.amount, pay: incoming.pay, usd: incoming.usd } : { amount, pay, usd };
  const verified = first || (incoming.position !== undefined && incoming.position === current.position);
  return { amount, pay, usd: verified ? incoming.usd ?? usd : usd ?? incoming.usd };
}

/** Whether the trade is a curve sell, whose own read also says what the trader made on it. */
export const sellsOnCurve = ({ side, venue }: Pick<HomeTickerTrade, "side" | "venue">) => side === "sell" && venue === "blast_curve";

export function latestHomeTickerTrade(current: HomeTickerTrade | null, incoming: HomeTickerTrade | null): HomeTickerTrade | null {
  if (!incoming) return current;
  if (!current) return incoming;
  if (sameHomeTrade(current, incoming)) {
    const actor = current.actor ?? incoming.actor;
    const position = incoming.position ?? current.position;
    const venue = (incoming.position ? incoming.venue : current.venue) ?? current.venue ?? incoming.venue;
    const fees = current.fees ?? incoming.fees;
    // The verified fill can refine the amount while the cue keeps its original animation.
    const quote = reportedQuote(current, incoming);
    if (actor === current.actor && position === current.position && venue === current.venue && fees === current.fees
      && quote.amount === current.amount && quote.pay === current.pay && quote.usd === current.usd && quote.early === current.early) return current;
    return { ...current, ...quote, actor, fees, position, venue };
  }
  const order = compareEventCursors(incoming.position ?? incoming.id, current.position ?? current.id);
  if (order > 0) return incoming;
  return current;
}

/** A wallet or receipt can identify a transaction after several fills have landed. */
function sameTradeGroup(a: HomeTradeIdentity, b: HomeTradeIdentity) {
  return a.side === b.side && homeCoinKey(a.coin) === homeCoinKey(b.coin)
    && a.id.split(":", 2).join(":") === b.id.split(":", 2).join(":");
}

function updateHomeTape(
  { setTrade, mine }: HomeTradeHistory, identity: HomeTradeIdentity,
  incoming: HomeTickerTrade | null, { trader, venue, own }: ReturnType<typeof noteHomeTrade>,
) {
  const sibling = (fill: HomeTickerTrade) => sameTradeGroup(fill, identity);
  if (own || mine({ actor: trader })) {
    setTrade((current) => current && sibling(current) ? null : current);
    return;
  }
  const identify = (fill: HomeTickerTrade) => trader && !fill.actor && sibling(fill) ? { ...fill, actor: trader } : fill;
  const observe = (current: HomeTickerTrade | null) => {
    const matching = current && sameHomeTrade(current, identity);
    const observed = incoming ?? (matching ? { ...current, actor: trader, venue } : null);
    return latestHomeTickerTrade(current && identify(current), observed);
  };
  setTrade(observe);
}

/** A pop and its trader: null while nobody has said who, and for a trade a receipt on this tab claimed. */
type HomeTradePop = TradePop & Readonly<{ actor: string | null }>;
type HomeTradePops = Readonly<{ pops: ReadonlyMap<string, HomeTradePop>; seq: number }>;
const NO_POPS: HomeTradePops = { pops: new Map(), seq: 0 };

export type HomeTradeHistory = ReturnType<typeof useHomeTradeHistory>;

/** Whether this trade is one of the viewer's own, by the wallets the account reports. */
export type HomeOwnTrade = (trade: Pick<HomeTickerTrade, "actor"> | null) => boolean;

/**
 * `value` as a copy of the tape may hold it, beside the `current` trade that copy shows. The viewer's own
 * trade is never taken; one already on the tape and only now known to be the viewer's leaves it.
 */
export function tapeTrade(mine: HomeOwnTrade, current: HomeTickerTrade | null, value: HomeTickerTrade | null): HomeTickerTrade | null {
  if (!mine(value)) return value;
  return current && value && sameHomeTrade(current, value) ? null : current;
}

/**
 * Keep trade IDs and the ticker's last trade when Home switches lists. Row pops belong to the mounted list.
 *
 * The ticker is the tape of what other traders are doing, so it never holds one of the viewer's own trades:
 * the viewer's own buy is confirmed by its own receipt, and showing it here as well put the same buy on
 * screen twice (both land top centre). A fill whose trader is only reported later leaves the ticker the
 * moment it is known to be the viewer's own, and one the feed never names is caught by its receipt
 * (`own-trades.ts`). `own` is for tests: every surface uses the account's wallets.
 */
export function useHomeTradeHistory(own?: ReadonlySet<string>) {
  const account = useOwnWallets();
  const wallets = own ?? account;
  const [latest, setLatest] = useState<HomeTickerTrade | null>(null);
  // Both sides are canonical already: wallets through `socialAddressSchema`, actors through `SUI_OBJECT_ID_PATTERN`.
  // The codebase compares those raw (`buy-alerts/followed-buys.ts`, `use-trading-portfolio.ts`), so this does too.
  const mine = useCallback<HomeOwnTrade>((trade) => trade?.actor != null && wallets.has(trade.actor), [wallets]);
  // The account loads after the first trades, so a trade the tape took before it knew whose it was leaves
  // the moment the wallets arrive. Dropped here, in render, rather than hidden on the way out: the tape
  // then holds only what it shows, so signing out cannot bring it back.
  const [judged, setJudged] = useState(() => mine);
  if (judged !== mine) {
    setJudged(() => mine);
    if (mine(latest)) setLatest(null);
  }
  const setTrade = useCallback((next: SetStateAction<HomeTickerTrade | null>) => {
    setLatest((current) => tapeTrade(mine, current, typeof next === "function" ? next(current) : next));
  }, [mine]);
  const [expired, setExpired] = useState<string | null>(null);
  const [seen] = useState((): HomeTradeSeen => new Map());
  const [groups] = useState(() => new Map<string, HomeTradeGroup>());
  const key = latest ? `${homeCoinKey(latest.coin)}:${latest.side}:${latest.id}` : null;
  const expiresAt = latest?.expiresAt;
  // Who made this fill, if the tab does not know yet: the lookup in `TapeNames.tsx` answers within
  // its own turn, so a fill new to the tab can show a short address for a moment and be named from
  // then on. A follow already names the wallet, but only the fill can supply its sell return.
  // `position` is the fill's own cursor, which the indexer holds a row for; it is absent on a trade
  // inferred from balance changes, and such a fill has no row to name, so nothing is asked about it.
  const trader = latest?.actor ?? null;
  const tradeId = latest?.position ?? null;
  const withReturn = latest !== null && sellsOnCurve(latest);
  // Whoever draws the fill keeps its name while it is on screen (`useShownName`).
  useEffect(() => {
    if (trader !== null && tradeId !== null) wantTapeName(tradeId, trader, undefined, withReturn);
  }, [trader, tradeId, withReturn]);
  useEffect(() => {
    if (!key || expiresAt === undefined) return;
    const timer = window.setTimeout(() => setExpired(key), Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [key, expiresAt]);
  return { latestTrade: key === expired ? null : latest, setTrade, mine, seen, groups };
}

export type HomeBoardInput = Readonly<{
  initial: AppHomeRead | null;
  initialAt: number;
  nowMs: number;
  /** The lanes to stream: both curve lanes or Graduated on a phone, all three wider, none before the width is known. */
  followed: readonly AppHomeColumn[];
  tradeHistory?: HomeTradeHistory;
  trackTrades?: boolean;
}>;

const phone = {
  subscribe(listener: () => void) {
    const query = window.matchMedia?.(PHONE_QUERY);
    query?.addEventListener("change", listener);
    return () => query?.removeEventListener("change", listener);
  },
  get: () => window.matchMedia?.(PHONE_QUERY).matches ?? false,
  /** Unknown until hydration, so a phone never asks for all three lanes first. */
  server: () => null,
};

/** Whether the phone tree is the one on screen now; for effects, which run after hydration. */
export const phoneNow = (): boolean => phone.get();

/** True on a phone, false wider, null until hydration (the server hint only selects markup). */
export function useOnPhone(): boolean | null {
  return useSyncExternalStore(phone.subscribe, phone.get, phone.server);
}

function usePoolFallback(following: boolean, lanesLive: ReturnType<typeof useHomeLive>) {
  const legacyMetrics = following && lanesLive.legacyMetrics;
  const poolOwnsMarket = lanesLive.laneless || lanesLive.health === "stale";
  const [hadMarketFallback, setHadMarketFallback] = useState(false);
  if (!hadMarketFallback && following && poolOwnsMarket) setHadMarketFallback(true);
  // Keep the fallback attached while changing phone lanes on a stale relay.
  // Dropping it and subscribing to the previous rows again burns two socket
  // changes per switch, enough to leave the Graduated lane frozen for a minute.
  const usesPools = following && (poolOwnsMarket || legacyMetrics || (hadMarketFallback && !lanesLive.laneReady));
  return { legacyMetrics, hadMarketFallback, usesPools };
}

/**
 * Where the board's live rows come from: the lane feed, or (on a relay without it, or while its
 * publisher is stale) the visible rows' pools. A stale lane publisher can leave the market socket
 * healthy, so visible pools are followed until the publisher recovers. With fresh basic lanes, pools
 * only supply the missing observations.
 */
function useLaneSource(followed: HomeBoardInput["followed"], hasData: boolean) {
  const lanesLive = useHomeLive(followed);
  const following = followed.length > 0;
  const laneless = lanesLive.laneless;
  const { legacyMetrics, hadMarketFallback, usesPools } = usePoolFallback(following, lanesLive);
  const hasLaneBoard = following && APP_HOME_COLUMNS.some((lane) => lanesLive.views[lane] !== undefined);
  const boardRef = useRef<Board | null>(null);
  const pools = useHomePools((hasData || hasLaneBoard) && usesPools, boardRef, LAUNCHES_WINDOW, laneless);
  // Prefer HTTP during a socket outage when it has answered. Otherwise keep the last lane view while reconnecting.
  const showLaneBoard = hasLaneBoard && (!hasData || lanesLive.laneReady);
  return {
    lanesLive, laneless, legacyMetrics, hadMarketFallback, usesPools, showLaneBoard, boardRef, pools,
    staleLaneBoard: showLaneBoard && !lanesLive.laneReady,
    live: laneless ? pools : lanesLive,
  };
}

/**
 * The Home's board and its live state, shared by the phone and desktop trees: the read, the lane
 * feed (or, on a relay without it, the rows in view on their pools), graduated coins' prices, and
 * each coin's figures as shown. Trades on listed coins come back as pops (one per real trade) and
 * the latest trade, from the tab's existing activity hints and price stream.
 */
export function useHomeBoard({ initial, initialAt, nowMs, followed, tradeHistory, trackTrades = true }: HomeBoardInput) {
  const client = useAppQueryClient();
  const read = useQuery({
    ...appHomeQuery(LAUNCHES_WINDOW),
    initialData: initial?.window === LAUNCHES_WINDOW ? initial : undefined,
    initialDataUpdatedAt: initialAt,
    refetchInterval: (query) => recheckFailed(query) || BOARD_REFRESH_MS,
  }, client);
  const data = read.data;
  useHomeFreshness("Launches", data?.as_of, read.isRefetchError, followed.length > 0);
  const { lanesLive, laneless, legacyMetrics, hadMarketFallback, usesPools, showLaneBoard, staleLaneBoard, boardRef, pools, live } = useLaneSource(followed, data !== undefined);
  const stats = useMemo(() => {
    // Membership can fall back to HTTP. Keep the last dated observations for
    // coins still present, comparing each field against the read independently.
    const lane = laneStats(lanesLive.views, showLaneBoard ? undefined : data?.columns);
    return pools.stats.size ? withLegacyPoolMetrics(lane, pools.stats, !legacyMetrics || hadMarketFallback) : lane;
  }, [lanesLive.views, legacyMetrics, pools.stats, hadMarketFallback, showLaneBoard, data?.columns]);
  const board = useMemo(() => {
    if (!data && !showLaneBoard) return null;
    const columns = data?.columns ?? EMPTY_BOARD;
    const membership = showLaneBoard ? laneBoard(columns, lanesLive.views, LAUNCHES_WINDOW) : columns;
    return liveBoard(membership, laneless ? pools.launches : [], stats, nowMs);
  }, [data, laneless, nowMs, showLaneBoard, lanesLive.views, pools.launches, stats]);
  // The read answers for the coins with a paid place. One that its column leaves out streams like the rest.
  const clockMs = Math.max(nowMs, data?.clock_ms ?? 0);
  const paid = useMemo(() => paidCoins(data?.promoted, stats, clockMs), [data?.promoted, stats, clockMs]);
  const until = useMemo(() => new Map((data?.promoted ?? []).map((coin) => [homeCoinKey(coin), coin.promoted_until_ms ?? 0] as const)), [data?.promoted]);
  const followedBoard = useMemo(() => board && withPaidCoins(board, paid), [board, paid]);
  useLayoutEffect(() => { boardRef.current = followedBoard; }, [followedBoard, boardRef]);

  // Stream pools only for visible fallback rows. The pool set changes at most once per delay.
  const [inView, observeRow] = useRowsInView(usesPools);
  const viewed = useMemo(() => followedBoard && usesPools && inView ? viewedPools(followedBoard, inView) : [], [followedBoard, usesPools, inView]);
  const poolKey = viewed.join(",");
  // The visible rows need coverage even before the subscription is applied.
  // Readiness for the previous viewport cannot clear an active warning.
  // A refused lane hands prices to the rows. Until the observer reports which
  // rows are visible, keep the warning rather than restarting the join delay.
  const source = laneless && inView !== null ? poolKey : followed.join(",");
  const selected = laneless && pools.trackedPools === poolKey;
  const ready = laneless ? selected && pools.poolReady : lanesLive.laneReady;
  const word = useStreamWord(source, live.health, ready, () => void read.refetch({ cancelRefetch: false }));
  const priceStatus = homePriceStatus(source, ready, staleLaneBoard, selected && pools.limited, word);
  const { setPools } = pools;
  // `viewed` is read through its key: a new board with the same pools sets nothing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setPools(viewed), [poolKey, setPools]);

  const hasBoard = board !== null;
  const all = useMemo(() => followedBoard
    ? [...new Map(APP_HOME_COLUMNS.flatMap((column) => followedBoard[column].map((row) => [statKey(row.coin_type), row] as const))).values()]
    : [], [followedBoard]);
  const graduated = useMemo(() => followedBoard?.graduated ?? [], [followedBoard]);
  const { cues, onTradeCue, announcement } = useHomeSolid(all as unknown as readonly HomeListCoin[], hasBoard);
  const trades = useHomeTrades(all, hasBoard && trackTrades, tradeHistory);
  const onPriceTrade = onTradeCue === undefined ? undefined : (trade: MarketTradeCue) => {
    onTradeCue(trade);
    trades.onTrade(trade);
  };
  const prices = useHomePrices(graduated as unknown as Parameters<typeof useHomePrices>[0], hasBoard && trackTrades, onPriceTrade, undefined, data?.promoted?.map(({ coin_type }) => coin_type));
  const { curves } = pools;
  // A new function whenever a figure input changes, so lanes derived from it recompute then.
  const livePools = selected ? pools.livePools : null;
  const figuresOf = useMemo(() => memoizeFigures((coin) => liveFigures(coin, {
    price: newerHomePrice(prices, coin as unknown as Parameters<typeof newerHomePrice>[1], coin.live_inputs?.price_checkpoint ?? 0),
    ...(laneless && coin.launch_id ? curves.get(coin.launch_id) : undefined),
    stat: stats.get(statKey(coin.coin_type)),
    window: LAUNCHES_WINDOW,
    feedLive: livePools ? livePools.has(rowPool(coin) ?? "") : ready,
    nowMs,
  })), [prices, laneless, curves, stats, livePools, ready, nowMs]);

  return {
    read, data, board, live, laneless, staleLaneBoard, stats, cues, announcement, figuresOf, priceStatus,
    /** Watches a row (by `data-stat`) so its pool streams while visible on a relay with limited lane data. */
    observe: usesPools ? observeRow : undefined,
    trades: trades.state,
    paid: { coins: paid, until, clockMs },
    refetch: () => void read.refetch(),
  };
}

export function hasCurrentHomeLane(
  read: Pick<ReturnType<typeof useHomeBoard>["read"], "isError" | "isPending" | "isPlaceholderData">,
  live: ReturnType<typeof useHomeBoard>["live"],
  lane: AppHomeColumn,
): boolean {
  return (!read.isError && !read.isPending && !read.isPlaceholderData)
    || ("views" in live && live.laneReady && live.health === "live" && live.views[lane] !== undefined);
}

export function largeBuyAccent(side: MarketTradeCue["side"], usd: string | null | undefined, now: number, next: number) {
  const amount = exactDecimal(usd);
  return side === "buy" && amount !== null && atLeastPow10(amount, 3) && now >= next;
}

// A market cue can reach the card before its activity hint. Match only a physical curve
// event, never a transaction alias, account, coin or timestamp.
function popTiming(now: number, cursor: string, curveSell: boolean) {
  if (curveSell) return { sellPosition: cursor, expiresAt: now + CURVE_SELL_POP_MS };
  return { expiresAt: now + TRADE_POP_MS };
}

/** Only a verified swap can be paid in a currency outside the launch quote list. */
function tradeQuote(type: string | undefined, swap: boolean) {
  if (!type) return null;
  return createQuoteOf(type) ?? (swap ? coreCoin(type) : null);
}

/** One Home-wide listener on the tab's socket. Share fill identity and receipts with the
 * visible list, but give it its own seen set so it never consumes the list's flash. */
export function useHomeMarketTicker(history: HomeTradeHistory, enabled: boolean) {
  const [seen] = useState((): HomeTradeSeen => new Map());
  const { onTrade } = useHomeTrades(marketCoins(), enabled, { ...history, seen }, true);
  const receive = useEffectEvent(onTrade);
  useEffect(() => {
    if (!enabled) return;
    const subscription = tabMarketStream()?.subscribe({
      pools: [], priceCoins: marketTypes(), expected: null,
      listener: { state: () => {}, tradeCue: (cue) => receive(cue) },
    });
    return () => subscription?.stop();
  }, [enabled]);
}

/**
 * Pops and the ticker from Blast coins' trade hints (the tab's activity socket,
 * already open for Home's solid cues) and graduated coins' price-stream trades (pass `onTrade` to
 * `useHomePrices`). Any list of Home rows can use it (the phone's Trending does, with the Following chip on or off).
 */
export function useHomeTrades(all: readonly TickerCoin[], enabled: boolean, history?: HomeTradeHistory, tickerOnly = false) {
  const localHistory = useHomeTradeHistory();
  const tapeHistory = history ?? localHistory;
  const { latestTrade, seen, groups } = tapeHistory;
  const { amountsHidden } = useShellPrefs();
  const hidesOwn = useHidesOwn();
  const [state, setState] = useState(NO_POPS);
  const { returns } = useTapeNames();
  const shownPops = useMemo(() => {
    if (!state.pops.size || (!returns?.size && !amountsHidden)) return state.pops;
    const updated = new Map<string, TradePop>(state.pops);
    for (const [key, pop] of state.pops) {
      // While the viewer hides their money, a trade that is or may be theirs says only "Buy" or "Sell".
      if (hidesOwn(pop.actor)) {
        updated.set(key, { id: pop.id, side: pop.side, usd: null, quote: null });
        continue;
      }
      const sellReturn = pop.sellPosition && returns?.get(pop.sellPosition);
      if (sellReturn) updated.set(key, { ...pop, sellReturn });
    }
    return updated;
  }, [amountsHidden, hidesOwn, returns, state.pops]);
  const nextAccent = useRef(0);
  const nextExpiry = Math.min(...Array.from(state.pops.values(), (pop) => pop.expiresAt ?? Infinity));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setState((previous) => ({ ...previous, pops: new Map([...previous.pops].filter(([, pop]) => (pop.expiresAt ?? 0) > now)) }));
    }, Math.max(0, nextExpiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nextExpiry]);
  const push = (row: TickerCoin, { cursor, side, atMs, venue, fees, usd, quoteType, quoteAtoms, actor, provisional = false, swap = false, physical = false, indexed = false }: Readonly<{
    cursor: string;
    side: MarketTradeCue["side"];
    atMs: number;
    venue?: ActivityVenue;
    fees?: ActivityTradeFees;
    usd?: string | null;
    quoteType?: string;
    quoteAtoms?: string;
    actor?: string;
    provisional?: boolean;
    swap?: boolean;
    physical?: boolean;
    /**
     * This fill came from an activity hint, so the indexer holds a row at `cursor` and the trader can
     * be looked up by it. A price-stream cue carries the venue swap's cursor instead, which `activity`
     * has no row for -- the indexer writes activity for Blast-launched coins only, and an ecosystem
     * coin's swaps go to `tracked_pool_trades` -- so asking about one is a 404 that no retry can fix.
     */
    indexed?: boolean;
  }>) => {
    const key = homeCoinKey(row);
    const noted = noteHomeTrade({ seen, groups }, key, {
      cursor, side, quoteKey: coinKey(quoteType) ?? "", venue, actor, physical,
      // Asked only for a trade new to this tab: the receipt names no wallet, so it is matched by the coin
      // and side the viewer just traded. Its answer is kept with the transaction, so every later part of
      // the viewer's own buy stays off the tape too.
      claimOwn: (tx) => takeOwnTrade(row.coin_type, side, tx),
    });

    const { id, actorOnly, trader, venue: tradeVenue, pop } = noted;
    const quote = tradeQuote(quoteType, swap);
    const amount = quote && quoteAtoms ? Number(quoteAtoms) / 10 ** quote.decimals : 0;
    const position = physical && indexed ? cursor : undefined;
    const tickerTrade: HomeTickerTrade | null = !actorOnly && quote && amount > 0 && Number.isFinite(amount)
      ? {
        id, position, coin: row, actor: trader, side, atMs, venue: tradeVenue, amount, pay: quote.symbol, usd, big: solidLarge(usd),
        expiresAt: Date.now() + BUY_TICKER_MS,
        early: provisional,
        ...(fees && { fees: { ...fees, quoteDecimals: quote.decimals, quoteSymbol: quote.symbol } }),
      }
      : null;
    if (homeTickerCoin({ coinType: row.coin_type, name: row.name, symbol: row.symbol }) && (noted.own || tickerTrade || trader || tradeVenue)) {
      updateHomeTape(tapeHistory, { id, side, coin: row }, tickerTrade, noted);
    }
    // Another list may have recorded this transaction's fill first (shared groups): this list still pops it once.
    if (!pop || tickerOnly || modalOpen()) return;
    const quoteText = quote && quoteAtoms ? solidNativeAmount(quoteAtoms, quote.decimals, quote.symbol) : null;
    const value = exactDecimal(usd);
    const now = Date.now();
    const huge = largeBuyAccent(side, usd, now, nextAccent.current);
    if (huge) nextAccent.current = now + 10_000;
    const kept = { side, actor: noted.own ? null : trader, ...popTiming(now, cursor, physical && side === "sell" && venue === "blast_curve") };
    setState((previous) => {
      const seq = previous.seq + 1;
      const pops = new Map(previous.pops);
      if (!pops.has(key) && pops.size >= MAX_RECENT_TRADES) {
        const first = pops.keys().next().value;
        if (first !== undefined) pops.delete(first);
      }
      pops.set(key, usd && value && value.n > 0n
        ? { ...kept, id: seq, usd, huge }
        : { ...kept, id: seq, usd: null, quote: quoteText });
      return { pops, seq };
    });
  };
  const fromHint = useEffectEvent((hint: FreshnessHint) => {
    const trade = hint.trade;
    if (!trade?.kind || !trade.timestampMs || Math.abs(Date.now() - trade.timestampMs) > FRESH_TRADE_MS) return;
    const row = all.find((coin) => (trade.presaleId && coin.presale_id === trade.presaleId) || (trade.coinType && coinKey(coin.coin_type) === coinKey(trade.coinType)));
    if (!row) return;
    // A native curve event has its own cursor even on indexers that omit fee details. Its committed hint repeats the
    // cursor of the early one, so what it says replaces that estimate.
    const [, , event, part] = trade.cursor.split(":");
    const curveFill = trade.venue === "blast_curve" && event !== BALANCE_EVENT_SLOT && part === "0";
    const curveSale = curveFill && trade.kind === "trade_sell";
    // A card can pop without taking the tape, including the viewer's own sale or a
    // second coin selling in the same frame. The tape deduplicates reads by cursor.
    // A provisional trade's row is not committed yet, so the reader cannot name it; its committed hint can.
    if (curveSale && trade.actor && !trade.provisional) wantTapeName(trade.cursor, trade.actor, undefined, true);
    push(row, {
      ...trade, atMs: trade.timestampMs, side: trade.kind === "trade_buy" ? "buy" : "sell",
      physical: curveFill || trade.fees !== undefined,
      // An activity hint is the indexer's own row, so its cursor is one the reader can be asked about.
      indexed: !trade.provisional,
    });
  });
  useEffect(() => {
    if (!enabled || tickerOnly) return;
    return tabActivityHints()?.subscribeHints((hint) => fromHint(hint));
  }, [enabled, tickerOnly]);
  const onTrade = (trade: MarketTradeCue) => {
    if (!enabled || Math.abs(Date.now() - trade.timestamp_ms) > FRESH_TRADE_MS) return;
    const row = all.find((coin) => coinKey(coin.coin_type) === trade.coin_type);
    const venue = trade.pool_key?.split(":", 1)[0];
    if (row) push(row, {
      ...trade, atMs: trade.timestamp_ms, venue: venue && isVenue(venue) ? venue : undefined,
      quoteType: trade.quote_type, quoteAtoms: trade.quote_atoms, swap: trade.source === "coin_swap", physical: true,
    });
  };
  return { state: { ...state, pops: shownPops, latestTrade }, onTrade };
}

export type HomeLanes = Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>>;

/** `open` is the one lane on screen on a phone; every other frame shows them all. */
export function useLaneHold(lanes: HomeLanes, view: string, rankKey: (column: AppHomeColumn) => string, open?: AppHomeColumn) {
  const seen = (column: AppHomeColumn) => open === undefined || open === column;
  const ranks = {
    new: useRankHold(lanes.new ?? [], homeCoinKey, view + rankKey("new"), { shown: seen("new") }),
    graduating: useRankHold(lanes.graduating ?? [], homeCoinKey, view + rankKey("graduating"), { shown: seen("graduating") }),
    graduated: useRankHold(lanes.graduated ?? [], homeCoinKey, view + rankKey("graduated"), { shown: seen("graduated") }),
  };
  const shown = { ...lanes };
  for (const column of APP_HOME_COLUMNS) {
    if (lanes[column]) shown[column] = ranks[column].rows;
  }
  return { shown, ranks };
}

/**
 * The latest batch of arrivals a reader can see: coins in a column's rows after its filters.
 * A coin that waits behind the pill glows once it is shown. Rank churn and filtered-out coins never glow. Home stays silent: only the coin a trader has open sounds.
 */
export function useVisibleArrivals(arrivals: Readonly<{ items: readonly Arrival[]; seq: number }>, lanes: HomeLanes, ranks: ReturnType<typeof useLaneHold>["ranks"]) {
  const last = useRef(arrivals);
  const held = useRef<readonly Arrival[]>([]);
  useLayoutEffect(() => {
    const came = last.current === arrivals ? held.current : [...held.current, ...arrivals.items];
    last.current = arrivals;
    if (!came.length) return;
    const waits = ({ key, column }: Arrival) => ranks[column].news?.waiting.some((row) => statKey(row.coin_type) === key) ?? false;
    held.current = came.filter(waits);
    const items = came.filter((event) => !waits(event));
    if (document.hidden || !items.length) return;
    const visible = visibleArrivals(items, lanes);
    const rows = new Map<string, HTMLElement>();
    for (const row of document.querySelectorAll<HTMLElement>("[data-list-row][data-stat][data-list-lane]")) {
      rows.set(row.dataset.listLane + ":" + row.dataset.stat, row);
    }
    // A snapshot-only legacy feed cannot prove a launch. Keep its data, skip the cue.
    for (const event of items) {
      const { key, column, cue, threshold } = event;
      if (event.signal?.aborted) continue;
      if (!cue || !claimCue(key, cue, threshold)) continue;
      const row = visible.get(column)?.has(key) ? rows.get(column + ":" + key) : undefined;
      const seen = row !== undefined && playCoinCue(row, cue, threshold, blastModeSwitch.getState().on);
      if (!seen && cue === "graduation") lightLane(column);
    }
  }, [arrivals, lanes, ranks]);
}
