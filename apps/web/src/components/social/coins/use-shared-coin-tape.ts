import { useEffect, useState } from "react";

import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { COIN_SWAP_TAPE_LIMIT, type MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { coreCoin, indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { solidFresh } from "#web/components/launchpad/activity/solid-event.ts";
import type { CoinTradeCue } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { cursorCheckpoint, tabMarketStream, type CoinTapeCoverage } from "#web/components/launchpad/market-stream-hub.ts";
import { withLiveRows } from "./indexed-pool-live.ts";

export function coinSwapUnits(swap: MarketCoinSwap) {
  const quote = createQuoteOf(swap.quote_type) ?? coreCoin(swap.quote_type);
  return { quoteType: swap.quote_type, quoteSymbol: quote?.symbol ?? "", quoteDecimals: quote?.decimals ?? null };
}

export function coinSwapRow(swap: MarketCoinSwap): ActivityRow {
  return {
    position: swap.cursor,
    checkpoint: cursorCheckpoint(swap.cursor)!,
    timestampMs: swap.timestamp_ms,
    digest: swap.digest,
    kind: swap.side === "buy" ? "venue_buy" : "venue_sell",
    source: `${swap.venue}:0x${swap.pool_id.slice(2)}`,
    actor: swap.sender,
    lifecycle: null,
    amounts: { quote: BigInt(swap.quote_amount), meme: BigInt(swap.base_amount) },
    ...(swap.usd_value === null ? {} : { volumeUsd: swap.usd_value }),
  };
}

function tradeCue(swap: MarketCoinSwap, fresh: boolean): CoinTradeCue {
  const { quoteType, quoteSymbol, quoteDecimals } = coinSwapUnits(swap);
  return {
    trade: { cursor: swap.cursor, timestampMs: swap.timestamp_ms, side: swap.side, quoteAmount: BigInt(swap.quote_amount), trader: swap.sender },
    receivedAt: fresh ? performance.now() : null,
    decimals: quoteDecimals,
    symbol: quoteSymbol,
    quoteType,
    tradeUsd: swap.usd_value,
    venue: swap.venue,
    pool: `${swap.venue}:${swap.pool_id}`,
  };
}

type Tape = Readonly<{
  coin: string;
  swaps: readonly MarketCoinSwap[];
  chartPool: VenuePoolKey;
  chartRows: readonly ActivityRow[];
  coverage: readonly [CoinTapeCoverage, ...CoinTapeCoverage[]];
  cue: CoinTradeCue | null;
}>;
export type SharedCoinTape =
  | Readonly<{ data: Tape; live: boolean }>
  | Readonly<{ data: null; live: false }>;

export function coveredCheckpoint(span: CoinTapeCoverage, checkpoint: number): boolean {
  return span.fromCheckpoint <= checkpoint && checkpoint <= span.throughCheckpoint;
}

/** A retained shared cue and pinned history stay quiet during a source change. */
export function latestCoinTapeCue(tape: SharedCoinTape, history: CoinTradeCue | null, pinned: CoinTradeCue | null): CoinTradeCue | null {
  const retained = tape.data?.cue;
  let latest = retained && (tape.live ? retained : { ...retained, receivedAt: null });
  for (const candidate of [tape.live ? null : pinned, history]) {
    if (!candidate) continue;
    const checkpoint = cursorCheckpoint(candidate.trade.cursor);
    if (checkpoint === null || (tape.live && checkpoint >= tape.data.coverage[0].fromCheckpoint)) continue;
    if (tape.data?.coverage.some((span) => coveredCheckpoint(span, checkpoint))) continue;
    if (!latest || compareEventCursors(latest.trade.cursor, candidate.trade.cursor) < 0) latest = candidate;
  }
  return latest ?? null;
}

/**
 * The newest swaps with none missing between them, newest first: across a gap they would not be the last trades. A live
 * swap is past its snapshot's last checkpoint, so only where the newest stretch began bounds it.
 */
export function newestStretch({ data }: SharedCoinTape): readonly MarketCoinSwap[] {
  return data ? data.swaps.filter((swap) => cursorCheckpoint(swap.cursor)! >= data.coverage[0].fromCheckpoint) : [];
}

/** One subscription drives the quiet recent list and the single foreground cue. */
export function useSharedCoinTape(coin: string, chartPool: VenuePoolKey, enabled: boolean): SharedCoinTape {
  const [tape, setTape] = useState<Tape | null>(null);
  const [readyCoin, setReadyCoin] = useState<string | null>(null);
  useEffect(() => {
    const hub = enabled && indexedPoolCoin(coin) ? tabMarketStream() : null;
    if (!hub) return;
    let visibleSince = Date.now();
    const visibility = () => { visibleSince = Date.now(); };
    document.addEventListener("visibilitychange", visibility);
    const subscription = hub.subscribe({
      pools: [], swapCoin: coin, expected: null,
      listener: {
        state: (state) => setReadyCoin(state === "live" ? coin : null),
        coinTape: (swaps, arrival, { fromCheckpoint, throughCheckpoint }) => {
          const fresh = arrival !== null && arrival.timestamp_ms >= visibleSince && !document.hidden && solidFresh(arrival.timestamp_ms, Date.now());
          setTape((prior) => {
            const preceding = prior?.coin === coin && prior.chartPool === chartPool ? prior : null;
            const earlier = preceding?.swaps.filter((swap) => cursorCheckpoint(swap.cursor)! < fromCheckpoint)
              .slice(0, COIN_SWAP_TAPE_LIMIT - swaps.length) ?? [];
            const checkpoints = earlier.map((swap) => cursorCheckpoint(swap.cursor)!);
            // Keep the earlier spans represented in the tape so pinned aliases stay excluded across gaps.
            const priorCoverage = preceding?.coverage
              .filter((span) => checkpoints.some((checkpoint) => coveredCheckpoint(span, checkpoint)))
              .map((span) => ({ ...span, throughCheckpoint: Math.min(span.throughCheckpoint, fromCheckpoint - 1) })) ?? [];
            const recent = [...swaps, ...earlier];
            const retainedChartRows = preceding?.chartRows ?? [];
            const newChartRows = swaps.filter((swap) =>
              `${swap.venue}:${swap.pool_id}` === chartPool &&
              !retainedChartRows.some((row) => row.position === swap.cursor),
            ).map(coinSwapRow);
            return {
              coin, coverage: [{ fromCheckpoint, throughCheckpoint }, ...priorCoverage], swaps: recent,
              chartPool, chartRows: newChartRows.length ? withLiveRows(retainedChartRows, newChartRows) : retainedChartRows,
              cue: recent[0] ? tradeCue(recent[0], fresh) : null,
            };
          });
        },
      },
    });
    return () => {
      subscription.stop();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [coin, chartPool, enabled]);

  const live = enabled && readyCoin === coin;
  const current = tape?.coin === coin && tape.chartPool === chartPool ? tape : null;
  return current ? { data: current, live } : { data: null, live: false };
}
