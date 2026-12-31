import { useEffect, useState } from "react";

import { bpsOrNull } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { frameDayChange, type CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";

import { exactAtoms } from "@blast/core/lib/exact-amount.ts";
import { quoteValueUsd } from "@blast/core/modules/launchpad-contract/market-cap-usd.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";

import { newestAnswer } from "#web/lib/newest-answer.ts";
import type { ChartPriceUpdate } from "../chart/chart-live-price.ts";
import { frameHolders, frameTradedSince, type HolderRead } from "./frame-evidence.ts";
import { coinKey, tabMarketStream, type FenceDetail, type MarketStreamListener, type MarketStreamState } from "../market-stream-hub.ts";

/** One window's figures, as the frame sends them; each is null when the frame leaves it out. */
export type LiveWindow = Readonly<{
  /** Wallets that bought in the window, not buys: ten buys by one wallet is one buyer. */
  buyers: number | null;
  sellers: number | null;
  buys: number | null;
  sells: number | null;
  trades: number | null;
  /** No total while `unpriced` is not 0. */
  volumeUsd: string | null;
  /** What wallets paid in and took out, in dollars: of the quote coin's price at the message, or with `ownRates` of each trade's own time. Null for a side with a trade nobody priced. */
  boughtUsd: string | null;
  soldUsd: string | null;
  ownRates: boolean;
  /** How many of the trades have no price; null when the server does not say. */
  unpriced: number | null;
  /** The move over the window in basis points. */
  changeBps: number | null;
}>;

/**
 * How concentrated the coin is and who is holding it, from the frame's `health` block.
 *
 * Shares are basis points of the live supply. `devSold` is the one boolean: whether whoever
 * launched it has ever sold any, which is a different question from how much they hold now.
 */
export type LiveHealth = Readonly<{
  top10Bps: number | null;
  /** The 25 largest holders' share, the same wallets left out as `top10Bps`. */
  top25Bps: number | null;
  devBps: number | null;
  devSold: boolean | null;
  /** Everything the launcher's own wallet bought and sold of the coin, in basis points of the live supply (decimal strings: bought can pass 10000). */
  devBoughtBps: string | null;
  devSoldBps: string | null;
  sniperBps: number | null;
  insiderBps: number | null;
  bundledBps: number | null;
  /**
   * The bonding curve's own share of the live supply, from `reserves`.
   *
   * It is what makes `top10Bps` readable. Live supply is the denominator for every share here, and
   * the curve sits in it, so on a coin still filling, most of the supply is the curve's and the ten
   * largest wallets' share reads low however concentrated the wallets that do hold it are. Home's
   * polled read cannot answer this -- `homeTraderStatsSchema` says so in as many words -- which is
   * why a share from the poll is not comparable across the curve boundary and one from here is.
   */
  curveBps: number | null;
}>;

/** Dollars per whole quote coin, and when that was published, where it is known. */
export type QuoteRate = Readonly<{ rate: string | null; rateAsOf?: number | null }>;

/** A coin's numbers from its latest `coin_stats` frame; each is null when the frame leaves it out. */
export type LiveCoinStats = Readonly<{
  poolKey: string;
  checkpoint: number;
  /** The checkpoint's own time: a coin without an event gets no newer frame, and its moves age. */
  asOfMs: number;
  /** The pool's price that the moves are of, in the text its trades carry. */
  price: string | null;
  /** The quote coin's dollars that the frame counted with, and when they were published: its moves are of the price in dollars. */
  quoteUsd: QuoteRate | null;
  lifecycle: string | null;
  holders: number | null;
  /** The reader could not count holders for this checkpoint: absent is not the same as zero. */
  holdersUnavailable: boolean;
  /** The last count a frame carried, with its own date: a later frame that says nothing of holders keeps it (`newerStats`). */
  holderRead: HolderRead | null;
  /** Every frame so far proves a trade at or after this time; 0 when none did. */
  tradedSinceMs: number;
  fdvUsd: string | null;
  marketCapUsd: string | null;
  /** How far the curve has filled, in basis points; null once there is no curve. */
  progressBps: number | null;
  /** The money buyers have paid into a filling curve, in dollars; null off a curve, or without its quote coin's rate. */
  curveUsd: string | null;
  health: LiveHealth;
  /** The windows the app reads. The frame also carries 1m and 6h; nothing here asks for them yet. */
  windows: Readonly<{ "5m": LiveWindow; "1h": LiveWindow; "6h": LiveWindow; "24h": LiveWindow }>;
  /**
   * The frame's `volume_24h`: the one 24h volume Home shows too (curve tape trades plus DEX swaps,
   * whole minutes). Null when the frame has none; `window_24h` is the tape alone and never stands in.
   */
  volumeUsd: string | null;
  /** False when `volumeUsd` is a partial sum (an unpriced trade, or coverage short of the window): its label says it is a priced subtotal. */
  volumeComplete: boolean;
  /** The day's move in basis points: the day window's own, so the header and the block of buys and sells say one figure (`frameDayChange`). */
  changeBps: number | null;
}>;

/**
 * The figures of a `coin_stats` frame (protocol.md section 4).
 *
 * The hub parses every frame with `coinStatsFrameSchema` before a listener sees it
 * (`market-stream-hub.ts:1291`), so this reads a typed frame and checks nothing again. It used to
 * take `unknown` and re-validate four field kinds by hand, which both repeated that parse and cost
 * the page the rest of the frame: liquidity, the per-window flow and the health block were decoded
 * away, and the figures drawn from them were polled at 15 and 60 seconds instead of arriving live.
 * Keeping the frame's own shape is also why nothing here needs changing when the reader adds a
 * field -- the schema already carries it.
 */
export function liveCoinStats(frame: CoinStatsFrame): LiveCoinStats {
  /** The frame's own window type, so a field the reader adds needs no second declaration here. */
  const quoteDecimals = frame.quote_decimals == null ? null : Number(frame.quote_decimals);
  const inUsd = (atoms: string | null | undefined) => quoteValueUsd(exactAtoms(atoms, quoteDecimals), frame.quote_usd);
  const windowOf = (window: NonNullable<CoinStatsFrame["windows"]>["5m"]): LiveWindow => {
    // The two sides are of one rule: the quote coin's one price serves only a server that sends neither in dollars.
    const ownRates = window?.buy_usd !== undefined || window?.sell_usd !== undefined;
    return {
      buyers: window?.buyers ?? null,
      sellers: window?.sellers ?? null,
      buys: window?.buys ?? null,
      sells: window?.sells ?? null,
      trades: window?.trades ?? null,
      volumeUsd: window?.volume_usd ?? null,
      boughtUsd: (ownRates ? window?.buy_usd : inUsd(window?.buy_quote)) ?? null,
      soldUsd: (ownRates ? window?.sell_usd : inUsd(window?.sell_quote)) ?? null,
      ownRates,
      unpriced: window?.unpriced ?? null,
      changeBps: bpsOrNull(window?.change_bps),
    };
  };
  const windows = frame.windows ?? null;
  const health = frame.health ?? null;
  const holderRead = frameHolders(frame);
  const quoteUsd = quoteValueUsd({ n: 1n, scale: 0 }, frame.quote_usd);
  return {
    poolKey: frame.pool_key,
    checkpoint: frame.checkpoint,
    asOfMs: frame.timestamp_ms,
    price: frame.price ?? null,
    quoteUsd: quoteUsd ? { rate: quoteUsd, rateAsOf: Number(frame.quote_usd?.publish_time) * 1_000 } : null,
    lifecycle: frame.lifecycle ?? null,
    holders: holderRead?.holders ?? null,
    holdersUnavailable: frame.holders_unavailable === true,
    holderRead,
    tradedSinceMs: frameTradedSince(frame),
    fdvUsd: frame.market?.fdv_usd ?? null,
    marketCapUsd: frame.market?.market_cap_usd ?? null,
    progressBps: frame.progress_bps ?? null,
    curveUsd: frame.lifecycle === "migrated" ? null : inUsd(frame.liquidity_quote),
    health: {
      top10Bps: health?.top10_bps ?? null,
      top25Bps: health?.top25_bps ?? null,
      devBps: health?.dev_bps ?? null,
      devSold: health?.dev_sold ?? null,
      devBoughtBps: health?.dev_bought_bps ?? null,
      devSoldBps: health?.dev_sold_meme_bps ?? null,
      sniperBps: health?.sniper_bps ?? null,
      insiderBps: health?.insider_bps ?? null,
      bundledBps: health?.bundled_bps ?? null,
      curveBps: health?.reserves?.find((reserve) => reserve.label === "curve")?.bps ?? null,
    },
    windows: { "5m": windowOf(windows?.["5m"]), "1h": windowOf(windows?.["1h"]), "6h": windowOf(windows?.["6h"]), "24h": windowOf(windows?.["24h"]) },
    volumeUsd: frame.volume_24h?.usd ?? null,
    volumeComplete: frame.volume_24h?.usd_complete !== false,
    changeBps: bpsOrNull(frameDayChange(frame)),
  };
}

/** `next` unless `current` is newer: stats are state, the newest checkpoint wins. The holder count and the proof of a trade keep their own dates. */
export function newerStats(current: LiveCoinStats | null, next: LiveCoinStats): LiveCoinStats {
  if (!current) return next;
  if (newestAnswer(current, next, (stats) => stats.checkpoint) === current) return current;
  return { ...next, holderRead: next.holderRead ?? current.holderRead, tradedSinceMs: Math.max(current.tradedSinceMs, next.tradedSinceMs) };
}

/** Stats newer than a server read answered at `checkpoint`; null keeps the read. */
export function statsAfterRead(stats: LiveCoinStats | null, checkpoint: number | null): LiveCoinStats | null {
  return stats && (checkpoint === null || stats.checkpoint > checkpoint) ? stats : null;
}

/** How far a price is from the frame's: null where that cannot be told. */
function priceRatio(then: string | null | undefined, now: string | null | undefined): number | null {
  if (then && then === now) return 1;
  return Number(then) > 0 && now ? Number(now) / Number(then) : null;
}

/** Whether a price adds nothing to the frame's: none, an older one, or the same one read again. The same price can be a trade of its own, or only read again: candles name no trade. */
export function repeatsFrame(stats: LiveCoinStats, shown: ChartPriceUpdate | null): boolean {
  return !shown || (shown.provenance.checkpoint ?? -1) <= stats.checkpoint || (shown.price === stats.price && (shown.cursor === null || shown.poolKey !== stats.poolKey));
}

/**
 * The stream's move over a period (`changeBps`, of `stats`) for the pool's price `shown`. The page writes that price in
 * dollars at its own rate (`quote`), so where either differs from the frame's the move is measured again from the same
 * open: beside a price that fell with SUI alone, the frame's own could have the wrong sign. Without `quote` the page has
 * no dollars, and the pool's price alone counts. Null once the stats are `forMs` old, since the open has rolled on, and
 * where the two cannot be compared: another pool's price, or a frame without its own price or rate.
 */
export function streamedMove(stats: LiveCoinStats | null, changeBps: number | null | undefined, shown: ChartPriceUpdate | null, quote: QuoteRate | null, now: number | null, forMs = PORTFOLIO_PRICE_MAX_AGE_MS): number | null {
  if (!stats || changeBps == null) return null;
  const shownAsOf = shown?.provenance.timestampMs ?? 0;
  if (Math.max(now ?? 0, shownAsOf) - stats.asOfMs >= forMs) return null;
  if (!shown) return changeBps;
  if (shown.poolKey !== stats.poolKey) return null;
  const price = priceRatio(stats.price, shown.price);
  const rate = quote?.rate ? priceRatio(stats.quoteUsd?.rate, quote.rate) : 1;
  return price === null || rate === null ? null : Math.round((10_000 + changeBps) * price * rate - 10_000);
}

export type LiveCoin = Readonly<{
  /** Dev-only snapshot totals are never a market stats frame. */
  devHealth?: FenceDetail["devHealth"];
  /** Latest event at a join or recovery boundary. Quiet checkpoints alone never require a curve read. */
  lastEvent?: number;
  stats: LiveCoinStats | null;
  /** The stream is live on the chart's pool: its lists need no timer. */
  live: boolean;
  /**
   * The stream has not yet settled on the chart's pool, so its first stats may yet arrive. It ends
   * on the pool's first answer other than connecting, recovering (the relay still fencing the pool)
   * or paused (a tab opened in the background), or JOIN_HOLD_MS after the tab is shown, and never
   * comes back: a later reconnect keeps what is shown rather than holding the slot again on every retry.
   */
  joining: boolean;
}>;

const IDLE: LiveCoin = { stats: null, live: false, joining: false };
const JOINING: LiveCoin = { stats: null, live: false, joining: true };
const JOINING_STATES: ReadonlySet<MarketStreamState> = new Set(["connecting", "recovering", "paused"]);
/** Ours: the longest the 24h move keeps its place for a stream's first answer. A first join normally settles within a second or two. */
export const JOIN_HOLD_MS = 5_000;

/**
 * One coin's live header: joins the tab's market stream for `pools` (the screen's own pools, so the
 * stream does not widen) and keeps the latest `coin_stats` and the state of `pool` (the chart's pool,
 * first of `pools` by default). `stats` arrives once the hub relays `coin_stats` frames; until then
 * the screen keeps its read.
 */
export function useLiveCoin(request: Readonly<{
  coin: string | null;
  pools: readonly string[];
  pool?: string;
  expected: ExpectedDeployment | null;
  enabled: boolean;
  onMigration?: (coin: string) => void;
}>): LiveCoin {
  const { coin, expected, enabled } = request;
  const poolList = request.pools.join(",");
  const watched = request.pool ?? request.pools[0];
  const [shown, setShown] = useState<Readonly<{ key: string; value: LiveCoin }> | null>(null);
  const key = `${coin}:${poolList}:${watched}:${expected?.network}:${expected?.deployment}`;
  useEffect(() => {
    const hub = enabled && coin && poolList ? tabMarketStream() : null;
    if (!hub || !coin) return;
    let since = Date.now();
    let state: MarketStreamState | null = null;
    let stats: LiveCoinStats | null = null;
    let devHealth: FenceDetail["devHealth"];
    let lastEvent: number | undefined;
    let settled = false;
    // A pool that never settles (a relay that keeps failing its first snapshot, or never answers)
    // stops holding JOIN_HOLD_MS after the tab is shown: a coin opened in a background tab still
    // keeps its place for its first stats.
    let timer: number | undefined;
    const publish = () => setShown({ key, value: { stats, devHealth, lastEvent, live: state === "live", joining: !settled } });
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // Only a hidden tab waits; a shown tab that went offline (also paused) stops holding.
        if (settled || document.visibilityState === "hidden") return;
        settled = true;
        publish();
      }, JOIN_HOLD_MS);
    };
    arm();
    // Shown again (from a background tab, offline or not): the trader now sees the slot, so the hold restarts.
    const shown = () => {
      since = Date.now();
      if (document.visibilityState === "visible" && !settled) arm();
    };
    document.addEventListener("visibilitychange", shown);
    const expectedCoin = coinKey(coin);
    const listener: MarketStreamListener = {
      state: () => {},
      // One pool's state: the other pool may recover or wait for a slot without the header saying so.
      pool: (poolKey, next) => {
        if (poolKey !== watched || next === state) return;
        since = Date.now();
        state = next;
        if (next === "recovering" || next === "unavailable") devHealth = undefined;
        if (!JOINING_STATES.has(next)) settled = true;
        publish();
      },
      fence: (poolKey, _checkpoint, detail) => {
        if (poolKey !== watched) return;
        // A quiet pool can have health even before its first event, or at an unchanged cursor.
        if (detail.lastEvent <= (lastEvent ?? 0) && detail.devHealth === devHealth) return;
        devHealth = detail.devHealth;
        if (detail.lastEvent > (lastEvent ?? 0)) lastEvent = detail.lastEvent;
        publish();
      },
      stats: (frame) => {
        if (!expectedCoin || coinKey(frame.coin) !== expectedCoin) return;
        const before = stats;
        stats = newerStats(stats, liveCoinStats(frame));
        publish();
        if (state === "live" && before?.lifecycle && before.lifecycle !== "migrated" &&
          stats?.lifecycle === "migrated" && stats.checkpoint > before.checkpoint &&
          frame.timestamp_ms >= Math.max(since, Date.now() - 15_000) && frame.timestamp_ms <= Date.now() && !document.hidden) {
          request.onMigration?.(coin);
        }
      },
    };
    const subscription = hub.subscribe({ pools: poolList.split(","), expected, coin, listener });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
      subscription.stop();
    };
    // `expected` is keyed by its network and deployment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  // No stream in this runtime (no WebSocket): nothing will arrive, so nothing is held.
  if (!enabled || !coin || !poolList || typeof WebSocket === "undefined") return IDLE;
  return shown?.key === key ? shown.value : JOINING;
}
