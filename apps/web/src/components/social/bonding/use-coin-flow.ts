import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { readCoinCandles } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowWindow } from "#web/components/blast-ui/blocks/coin/CoinFlow.tsx";
import type { CoinReturns } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { isExecution } from "#web/components/launchpad/chart/chart-live-model.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinKey, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { atBatchEnd } from "#web/components/launchpad/paced-source.ts";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import { fiveMinuteMove, flowCounts, FLOW_PAGES, FLOW_SERVES_MS, flowOf, type FlowCounts, type FlowPage, type FlowPageName, type FlowTrade } from "./coin-flow.ts";
import { PRESSURE_SERVES_MS } from "./coin-market-facts.ts";

/** The stream adds each trade as it lands, so a page is read again only to let go of what the stream may have missed. */
const FLOW_POLL_MS = 4 * 60_000;

/** One page of the coin's merged candles, across its pools and its graduation. The same address for every viewer, so the edge answers most of them. */
function useFlowPage(coinType: string | null, name: FlowPageName): FlowPage | null | undefined {
  const { interval, limit } = FLOW_PAGES[name];
  const coin = coinKey(coinType);
  const { data, isPending, isError } = useQuery({
    queryKey: ["coin-flow", coin, interval],
    enabled: coin !== null,
    queryFn: async ({ signal }): Promise<FlowPage | null> => {
      const read = await readIndexedPool("Trades unavailable", signal, (market) => readCoinCandles(coin!, { interval, limit }, market));
      const { checkpoint, timestampMs } = read.provenance;
      if (read.status !== "fresh" || read.data.kind === "refused" || checkpoint === null || timestampMs === null) return null;
      return { checkpoint, timestampMs, candles: read.data.value.candles };
    },
    ...indexedPoolPolling(FLOW_POLL_MS),
  }, useAppQueryClient());
  if (coin === null || (isError && !data)) return null;
  return isPending ? undefined : data;
}

const NO_TRADES: ReadonlyMap<string, FlowTrade> = new Map();

/** The coin's trades since the page opened, on the stream it already has (`observe` never opens or widens one). */
function useStreamedTrades(coinType: string | null): ReadonlyMap<string, FlowTrade> {
  const [store, setStore] = useState({ coinType, trades: NO_TRADES });
  if (store.coinType !== coinType) setStore({ coinType, trades: NO_TRADES });
  useEffect(() => {
    const hub = coinType ? tabMarketStream() : null;
    if (!hub || !coinType) return;
    const landed = new Map<string, FlowTrade>();
    let frame = 0;
    const changed = () => {
      frame = 0;
      setStore({ coinType, trades: new Map(landed) });
    };
    const stop = hub.observe(coinType, {
      live: () => {},
      trade: ({ checkpoint, trade }) => {
        if (!isExecution(trade) || landed.has(trade.cursor)) return;
        landed.set(trade.cursor, { checkpoint, timestampMs: trade.timestampMs, side: trade.side });
        // Every page that still serves has counted what is older.
        for (const [cursor, { timestampMs }] of landed) {
          if (trade.timestampMs - timestampMs <= FLOW_SERVES_MS) break;
          landed.delete(cursor);
        }
        // However many trades land, the block is drawn once a frame.
        if (!atBatchEnd(changed) && !frame) frame = requestAnimationFrame(changed);
      },
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [coinType]);
  return store.trades;
}

type Counts = Readonly<Record<FlowWindow, FlowCounts | null | undefined>>;
const UNREAD: Counts = { "5m": undefined, "1h": undefined, "6h": undefined, "24h": undefined };
const UNKNOWN: Counts = { "5m": null, "1h": null, "6h": null, "24h": null };

/**
 * The coin's buys and sells over every window, and its last five minutes' move. Two small reads a coin, shared with
 * every other caller on the page. `whole`: a Blast launch, whose record starts with its first trade.
 */
function useCoinTradeCounts({ coinType, whole, price }: Readonly<{ coinType: string | null; whole: boolean; price: string | null }>): Readonly<{ counts: Counts; fiveMinutes: number | null | undefined }> {
  const short = useFlowPage(coinType, "short");
  const long = useFlowPage(coinType, "long");
  const trades = useStreamedTrades(coinType);
  const now = useServingClock(coinType !== null);
  if (coinType === null) return { counts: UNKNOWN, fiveMinutes: null };
  if (now === null) return { counts: UNREAD, fiveMinutes: undefined };
  return {
    counts: flowOf({ short, long }, trades.values(), now, whole),
    fiveMinutes: short === undefined ? undefined : fiveMinuteMove(short, price, now),
  };
}

export type PoolDay = Readonly<{ asOf: number; usd: string | null; partial: boolean }>;

/** SUI has no Home aggregate, so its header takes the day's volume from the block's own page. Null for a page that does not cover the day. */
export function usePoolDay(coinType: string | null): PoolDay | null {
  const page = useFlowPage(coinType, "long");
  const now = useServingClock(coinType !== null);
  const day = now === null ? null : flowCounts("24h", page, [], now, false);
  return !page || !day ? null : { asOf: page.timestampMs, usd: day.usd, partial: day.partial };
}

const dollarsOf = (bought: number, sold: number, partial: boolean): FlowDollars =>
  ({ bought, sold, boughtText: readableUsd(numberDecimal(bought)), soldText: readableUsd(numberDecimal(sold)), partial });

/**
 * A window's dollars on each side, where somebody splits them: the day's from the page's own reads and trades
 * (`pressure`), a shorter window's from the coin's live frame while it still stands. A listed coin's frame has neither.
 */
function dollarsIn(window: FlowWindow, pressure: Pressure | null, stats: LiveCoinStats | null, now: number | null): FlowDollars | null {
  if (window === "24h") return pressure && dollarsOf(pressure.bought, pressure.sold, Boolean(pressure.partial) || pressure.unpriced > 0);
  if (!stats || now === null || now - stats.asOfMs > PRESSURE_SERVES_MS) return null;
  const { boughtUsd, soldUsd } = stats.windows[window];
  return boughtUsd === null || soldUsd === null ? null : dollarsOf(Number(boughtUsd), Number(soldUsd), false);
}

/** What `CoinFlow` draws: the moves the page's period tiles show, the five-minute one, and each window's two sides. */
export function useCoinFlow({ coinType, whole, returns, price, pressure, stats }: Readonly<{
  coinType: string | null; whole: boolean; returns: CoinReturns;
  /** The pool's live price as its candles write it, or null while it waits. */
  price: string | null;
  pressure: Pressure | null; stats: LiveCoinStats | null;
}>): CoinFlowModel {
  const { counts, fiveMinutes } = useCoinTradeCounts({ coinType, whole, price });
  const now = useServingClock(stats !== null);
  return Object.fromEntries(FLOW_WINDOWS.map((window) => {
    const trades = counts[window];
    const move = window === "5m" ? fiveMinutes : returns.before?.includes(window) ? null : returns[window];
    return [window, { move, trades, dollars: trades && trades.buys + trades.sells > 0 ? dollarsIn(window, pressure, stats, now) : null }];
  })) as CoinFlowModel;
}
