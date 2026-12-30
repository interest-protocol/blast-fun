import { useEffect, useMemo, useState } from "react";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { atBatchEnd } from "#web/components/launchpad/paced-source.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { edgeMs, goesOn, type DayPressure } from "./coin-flow.ts";
import { framePressure, homePressure, NOTHING_LANDED, PRESSURE_SERVES_MS, pressureSince, type Landed, type PressureBase, type PressureTrade } from "./coin-market-facts.ts";
import { followTrades } from "./heard-trades.ts";

type Counted = Readonly<{ base: PressureBase | null; landed: Landed }>;
const NOT_COUNTED: Counted = { base: null, landed: NOTHING_LANDED };

/** One coin's trades as the stream told them, by cursor, so one told twice counts once, and what those a base left out come to. */
function landedTrades() {
  const held = new Map<string, PressureTrade>();
  let base: PressureBase | null = null;
  let landed = NOTHING_LANDED;
  let latestBuy = -1;
  const count = (trade: PressureTrade) => {
    const side = landed[trade.side];
    landed = {
      ...landed,
      newestMs: Math.max(landed.newestMs ?? trade.timestampMs, trade.timestampMs),
      [trade.side]: {
        usd: side.usd + (trade.usd ?? 0),
        priced: side.priced + (trade.usd === null ? 0 : 1),
        unpriced: side.unpriced + (trade.usd === null ? 1 : 0),
        wallets: null,
      },
    };
  };
  const recount = (next: PressureBase | null) => {
    base = next;
    landed = NOTHING_LANDED;
    if (next) for (const trade of held.values()) if (next.missed(trade)) count(trade);
  };
  return {
    add(cursor: string, trade: PressureTrade): boolean {
      if (held.has(cursor)) return false;
      // Home's read can fail for long. Every base that still stands counts what is older than it serves, so that goes, now and then.
      const oldest = held.values().next().value;
      if (oldest && trade.timestampMs - oldest.timestampMs > 2 * PRESSURE_SERVES_MS) {
        for (const [known, { timestampMs }] of held) if (trade.timestampMs - timestampMs > PRESSURE_SERVES_MS) held.delete(known);
        recount(base);
      }
      held.set(cursor, trade);
      if (trade.side === "buy") latestBuy = Math.max(latestBuy, trade.checkpoint);
      if (base?.missed(trade)) count(trade);
      return true;
    },
    // A trade beyond the page floor is ambiguous only if the new window
    // could include it. Trades after the cutoff are added to the new read.
    unconfirmed(previous: PressureBase, next: PressureBase, covered: number | undefined): boolean {
      for (const trade of held.values()) {
        if (trade.checkpoint > (covered ?? -1) && previous.missed(trade) && !next.missed(trade)) return true;
      }
      return false;
    },
    buyCheckpoint: () => latestBuy,
    coveredAt(through: number, cutoff: number): boolean {
      for (const trade of held.values()) {
        if (trade.timestampMs <= cutoff && trade.checkpoint > through) return false;
      }
      return true;
    },
    counted: (): Counted => ({ base, landed }),
    /** What landed since `next`: each trade is counted when it lands, and all of them anew only for another base. */
    since(next: PressureBase | null): Landed {
      if (next !== base) recount(next);
      return landed;
    },
    /** Every one of `bases` counts these by now, and so will each later one. */
    forget(bases: readonly PressureBase[]): void {
      for (const [cursor, trade] of held) if (!bases.some(({ missed }) => missed(trade))) held.delete(cursor);
    },
  };
}

/** The coin's trades since the page opened, from which checkpoint on none is missing, and what the newest of them brought the last base to. */
function useLandedTrades(coinType: string | null, pools: readonly string[] | null) {
  const key = pools?.join(",") ?? null;
  const [store, setStore] = useState(() => ({ coinType, trades: landedTrades(), counted: NOT_COUNTED, from: null as number | null }));
  if (store.coinType !== coinType) setStore({ coinType, trades: landedTrades(), counted: NOT_COUNTED, from: null });
  const { trades } = store;
  useEffect(() => {
    if (!coinType) return;
    let frame = 0;
    const changed = () => {
      frame = 0;
      setStore((current) => current.trades === trades ? { ...current, counted: trades.counted() } : current);
    };
    const stop = followTrades(coinType, key === null ? null : key.split(","), {
      from: (from) => setStore((current) => current.trades === trades && current.from !== from ? { ...current, from, counted: trades.counted() } : current),
      trade: (cursor, trade) => {
        // However many trades land, the bar is drawn once a frame.
        if (trades.add(cursor, trade) && !atBatchEnd(changed) && !frame) frame = requestAnimationFrame(changed);
      },
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [coinType, trades, key]);
  return store;
}

/**
 * Buying against selling, moved by each trade as it lands. The coin's live frame says the whole window through its
 * checkpoint. Where it does not (a listed coin), Home's read gives the window. Either way the trades it has not counted
 * are added, once every one of them was heard; until then the window ends where it was counted, and `upTo` says when.
 * Both come on the stream the page already has (`followTrades`), so this adds no request.
 */
export function useLivePressure({ coinType, coin, stats, pools = null, covered }: Readonly<{
  coinType: string | null; coin: HomeCoin | null; stats: LiveCoinStats | null; covered?: number;
  /** A listed coin's pools. */
  pools?: readonly string[] | null;
}>): Readonly<{ pressure: DayPressure | null; buyers: number | null }> {
  const listed = pools !== null;
  const { trades, counted, from } = useLandedTrades(coinType, pools);
  // Also what a page left in the background is held to when it is back.
  const now = useServingClock(true);
  const activity = windowActivity(coin, listed);
  const framed = useMemo(() => framePressure(stats, activity), [stats, activity]);
  // Price and activity are read independently. The swap scan shares the activity bound.
  const checkpoint = coin?.dex_swaps?.market_checkpoint;
  const candidate = useMemo(() => homePressure(activity, checkpoint, covered), [activity, checkpoint, covered]);
  const home = useCoveredHome(trades, candidate, checkpoint, covered, now);
  const hasSplit = !listed || (framed && framed.buy.usd + framed.sell.usd > 0);
  const through = checkpoint ?? covered;
  // Check only trades known when the read arrives. Later arrivals are
  // deltas, and must not switch us back to a frame with expired trades.
  const confirmed = useMemo(() => activity && through !== undefined
    && trades.coveredAt(through, activity.to_ms) ? through : null, [trades, through, activity]);
  const refreshed = home === candidate && newerWindow(home, confirmed, activity?.to_ms, stats, now);
  const base = !refreshed && hasSplit && framed?.serves(now) ? framed : home;
  // The frame can stop saying it, and Home's read, which is behind, then needs what the frame had counted.
  useEffect(() => { if (home) trades.forget(framed ? [home, framed] : [home]); }, [trades, home, framed]);
  const since = counted.base === base ? counted.landed : trades.since(base);
  const pressure = useMemo((): DayPressure | null => {
    if (base?.through !== undefined && goesOn({ from }, base.through)) return pressureSince(base, since, now);
    const alone = pressureSince(base, NOTHING_LANDED, now);
    return alone && now !== null && now - base!.asOfMs > edgeMs("24h") ? { ...alone, upTo: base!.asOfMs } : alone;
  }, [base, since, now, from]);
  const frameCheckpoint = base === framed ? stats?.checkpoint : undefined;
  const required = base === candidate ? null : Math.max(frameCheckpoint ?? -1, trades.buyCheckpoint());
  const buyers = windowBuyers(candidate, since, required, through, now);
  return { pressure, buyers };
}

function newerWindow(home: PressureBase | null, confirmed: number | null, cutoff: number | undefined,
  stats: LiveCoinStats | null, now: number | null) {
  return home && stats && confirmed !== null && confirmed >= stats.checkpoint
    && cutoff !== undefined && cutoff > stats.asOfMs && home.serves(now);
}

// Without a precise market checkpoint, keep the last defensible split plus
// its observed trades until the read covers them. The usual freshness cap applies.
function useCoveredHome(trades: ReturnType<typeof landedTrades>, candidate: PressureBase | null,
  checkpoint: number | undefined, covered: number | undefined, now: number | null) {
  const [last, setLast] = useState({ trades, home: candidate });
  const prior = last.trades === trades ? last.home : null;
  if (candidate && prior && prior !== candidate && checkpoint === undefined
    && prior.serves(now) && trades.unconfirmed(prior, candidate, covered)) return prior;
  if (last.trades !== trades || last.home !== candidate) setLast({ trades, home: candidate });
  return candidate;
}

const hasDollars = (side: HomeCoin["activity"]["bought"][number]) => Number(side.usd) > 0;

// A listed market can report volume with no allocation to either side. Its
// first streamed swap cannot stand for a full day. A new launch can start at zero.
function windowActivity(coin: HomeCoin | null, listed: boolean) {
  const activity = coin?.activity;
  if (!activity) return null;
  if (listed && !activity.bought.some(hasDollars) && !activity.sold.some(hasDollars)) return null;
  return activity;
}

// A migrated frame only counts curve wallets. Its dollar split may still need
// live trades that the all-venue Home buyer count already includes.
function windowBuyers(home: PressureBase | null, since: Landed, required: number | null,
  through: number | undefined, now: number | null) {
  if (!home?.serves(now)) return null;
  if (required !== null) return through !== undefined && through >= required ? home.buy.wallets : null;
  return since.buy.priced || since.buy.unpriced ? null : home.buy.wallets;
}
