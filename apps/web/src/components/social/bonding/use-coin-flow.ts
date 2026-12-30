import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { readCoinCandles } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowReading, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { CoinReturns } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { isExecution } from "#web/components/launchpad/chart/chart-live-model.ts";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { streamedMove, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinKey, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { atBatchEnd } from "#web/components/launchpad/paced-source.ts";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { dollarCoin } from "#web/components/social/coins/swap-model.ts";
import { spreadMs } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import { fiveMinuteMove, flowCounts, flowCovers, FLOW_PAGES, FLOW_SERVES_MS, flowOf, flowSides, type FlowCounts, type FlowPage, type FlowPageName, type FlowTrade, type Unheard } from "./coin-flow.ts";

/** The stream adds each trade as it lands, so a page is read again only to let go of what the stream may have missed. */
const FLOW_POLL_MS = 4 * 60_000;

/** One page of the coin's merged candles, across its pools and its graduation. The same address for every viewer, so the edge answers most of them. */
function useFlowPage(coinType: string | null, name: FlowPageName) {
  const { interval, limit } = FLOW_PAGES[name];
  const coin = coinKey(coinType);
  const { data, dataUpdatedAt, isPending, isError, refetch } = useQuery({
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
  const page: FlowPage | null | undefined = coin === null || (isError && !data) ? null : isPending ? undefined : data;
  return { page, readAt: dataUpdatedAt, refetch };
}

type Heard = Readonly<{ trades: ReadonlyMap<string, FlowTrade>; unheard: readonly Unheard[] }>;
/** Until the stream says it is live on the coin's pools, nothing after a page is known. */
const NOTHING_HEARD: Heard = { trades: new Map(), unheard: [{ from: null, to: null }] };

/** The coin's trades since the page opened, on the stream it already has (`observe` never opens or widens one), and when that stream was away. */
function useStreamedTrades(coinType: string | null): Heard {
  const [store, setStore] = useState({ coinType, heard: NOTHING_HEARD });
  if (store.coinType !== coinType) setStore({ coinType, heard: NOTHING_HEARD });
  useEffect(() => {
    const hub = coinType ? tabMarketStream() : null;
    if (!hub || !coinType) return;
    const landed = new Map<string, FlowTrade>();
    let { unheard } = NOTHING_HEARD;
    let frame = 0;
    const changed = () => {
      frame = 0;
      setStore({ coinType, heard: { trades: new Map(landed), unheard } });
    };
    const stop = hub.observe(coinType, {
      live: (live) => {
        const now = Date.now();
        const last = unheard.at(-1);
        const away = last !== undefined && last.to === null;
        if (live !== away) return;
        // Every page that still serves is newer than a gap this old.
        const recent = unheard.filter(({ to }) => to !== null && now - to <= FLOW_SERVES_MS);
        unheard = live ? [...recent, { from: last!.from, to: now }] : [...recent, { from: now, to: null }];
        changed();
      },
      trade: ({ checkpoint, trade }) => {
        if (!isExecution(trade) || landed.has(trade.cursor)) return;
        landed.set(trade.cursor, { checkpoint, timestampMs: trade.timestampMs, side: trade.side });
        // Every page that still serves has counted what is older.
        for (const held of landed) {
          if (trade.timestampMs - held[1].timestampMs <= FLOW_SERVES_MS) break;
          landed.delete(held[0]);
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
  return store.heard;
}

/** A page is read again this long after the stream comes back, spread so that tabs which lost it together do not ask together. */
const CATCH_UP_MS = 5_000;

type Counts = Readonly<Record<FlowWindow, FlowCounts | null | undefined>>;
const UNREAD: Counts = { "5m": undefined, "1h": undefined, "6h": undefined, "24h": undefined };
const UNKNOWN: Counts = { "5m": null, "1h": null, "6h": null, "24h": null };

/**
 * The coin's buys and sells over every window, and its last five minutes' move. Two small reads a coin, shared with
 * every other caller on the page. `whole`: a Blast launch, whose record starts with its first trade.
 */
function useCoinTradeCounts({ coinType, whole, price }: Readonly<{ coinType: string | null; whole: boolean; price: string | null }>): Readonly<{ counts: Counts; fiveMinutes: number | null | undefined }> {
  const { page: short, readAt, refetch } = useFlowPage(coinType, "short");
  const { page: long } = useFlowPage(coinType, "long");
  const { trades, unheard } = useStreamedTrades(coinType);
  const now = useServingClock(coinType !== null);
  // The stream is back, and the page is from before it left: the shortest window waits for one read, not for the poll.
  const behind = now !== null && short != null && unheard.at(-1)?.to !== null && !flowCovers("5m", short, unheard, now);
  useEffect(() => {
    if (!behind) return;
    const timer = setTimeout(() => void refetch(), spreadMs(CATCH_UP_MS, readAt, 1, 1));
    return () => clearTimeout(timer);
  }, [behind, readAt, refetch]);
  if (coinType === null) return { counts: UNKNOWN, fiveMinutes: null };
  if (now === null) return { counts: UNREAD, fiveMinutes: undefined };
  return {
    counts: flowOf({ short, long }, trades.values(), now, whole, unheard),
    fiveMinutes: short === undefined ? undefined : fiveMinuteMove(short, price, now, unheard),
  };
}

export type PoolDay = Readonly<{ asOf: number; usd: string | null; partial: boolean }>;

/** SUI has no Home aggregate, so its header takes the day's volume from the block's own page. Null for a page that does not cover the day. */
export function usePoolDay(coinType: string | null): PoolDay | null {
  const { page } = useFlowPage(coinType, "long");
  const now = useServingClock(coinType !== null);
  const day = now === null ? null : flowCounts("24h", page, [], now, false);
  return !page || !day ? null : { asOf: page.timestampMs, usd: day.usd, partial: day.partial };
}

/** Dollars bought less dollars sold, with a true minus sign: "Net +$4.1K". Less than half a cent is what adding up leaves, not a lean. */
function netText(bought: number, sold: number): string {
  const net = Math.abs(bought - sold) < 0.005 ? 0 : bought - sold;
  const size = readableUsd(numberDecimal(Math.abs(net)));
  return net === 0 ? `Net ${size}` : `Net ${net > 0 ? "+" : "\u2212"}${size}`;
}

function dollarsOf({ bought, sold, buyers, sellers, unpriced, partial }: Pressure): FlowDollars {
  const left = partial ? true : unpriced;
  return {
    bought, sold, boughtText: readableUsd(numberDecimal(bought)), soldText: readableUsd(numberDecimal(sold)),
    netText: netText(bought, sold), buyers, sellers, ...(left && { unpriced: left }),
  };
}

/** A move this old is of other five minutes. */
const FIVE_MINUTE_FRAME_MS = 60_000;

/**
 * The five-minute move in dollars, like every other tile, from the coin's own live frame. A coin that nobody has traded
 * for a minute has no such frame: its move is then of the pool's own coin, and says so.
 */
function useFiveMinuteMove(stats: LiveCoinStats | null, read: ChartPriceRead | null, now: number | null, inQuote: number | null | undefined): Pick<FlowReading, "move" | "moveIn"> {
  const currency = useCoinPriceCurrency();
  const dollars = streamedMove(stats, stats?.windows["5m"].changeBps, read?.price != null && !read.behindFence ? read : null, currency, now, FIVE_MINUTE_FRAME_MS);
  if (dollars !== null) return { move: dollars };
  const inDollars = !currency?.quoteType || dollarCoin(currency.quoteType);
  return { move: inQuote, ...(inQuote != null && !inDollars && { moveIn: currency.quoteSymbol }) };
}

/** What `CoinFlow` draws: the moves the page's period tiles show, the five-minute one, and each window's two sides. */
export function useCoinFlow({ coinType, whole, returns, read, pressure, stats, listed = null }: Readonly<{
  coinType: string | null; whole: boolean; returns: CoinReturns;
  /** The pool's live price as its candles write it. */
  read: ChartPriceRead | null;
  pressure: Pressure | null; stats: LiveCoinStats | null;
  /** A listed coin's other counts, for a day the candles do not cover. */
  listed?: Parameters<typeof flowSides>[0]["listed"];
}>): CoinFlowModel {
  const { counts, fiveMinutes } = useCoinTradeCounts({ coinType, whole, price: read?.price ?? null });
  const now = useServingClock(coinType !== null || stats !== null);
  const five = useFiveMinuteMove(stats, read, now, fiveMinutes);
  return Object.fromEntries(FLOW_WINDOWS.map((window): [FlowWindow, FlowReading] => {
    const move = window === "5m" ? five : { move: returns.before?.includes(window) ? null : returns[window] };
    if (now === null) return [window, { ...move, trades: counts[window] }];
    const { trades, pressure: sides, lastTrades } = flowSides({ window, counts: counts[window], stats, day: pressure, listed, now });
    return [window, { ...move, trades, dollars: sides && dollarsOf(sides), lastTrades }];
  })) as CoinFlowModel;
}
