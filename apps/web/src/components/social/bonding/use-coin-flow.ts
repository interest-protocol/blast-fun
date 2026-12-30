import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { readCoinCandles } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowReading, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { CoinReturns } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import type { ChartPriceRead, ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { streamedMove, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { dollarCoin } from "#web/components/social/coins/swap-model.ts";
import { spreadMs } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import { fiveMinuteMove, FLOW_PAGES, flowOf, flowSides, frameMoves, pageDay, type FlowPage, type FlowPageName } from "./coin-flow.ts";
import { useHeardTrades, type Heard } from "./heard-trades.ts";

/** The stream adds each trade as it lands, so a page is read again only for what the stream may have missed. */
const FLOW_POLL_MS = 4 * 60_000;
/** After a gap a page is read once more, this long after and spread over five times as long, as the tabs that lost the stream together come back together. */
const CATCH_UP_MS = 5_000;

/** One page of the coin's merged candles, across its pools and its graduation. The same address for every viewer, so the edge answers most of them. */
function useFlowPage(coinType: string | null, name: FlowPageName, gap: number | null = null): FlowPage | null | undefined {
  const { interval, limit } = FLOW_PAGES[name];
  const coin = coinKey(coinType);
  const queryKey = ["coin-flow", coin, interval];
  const { data, isPending, isError, refetch } = useQuery({
    queryKey,
    enabled: coin !== null,
    queryFn: async ({ signal, client }): Promise<FlowPage | null> => {
      const read = await readIndexedPool("Trades unavailable", signal, (market) => readCoinCandles(coin!, { interval, limit }, market));
      const { checkpoint, timestampMs } = read.provenance;
      const held = client.getQueryData<FlowPage | null>(queryKey) ?? null;
      // An answer without a page, or from before the one held, takes nothing back: that one is still whole up to its own checkpoint.
      if (read.status !== "fresh" || read.data.kind === "refused" || checkpoint === null || timestampMs === null || checkpoint < (held?.checkpoint ?? -1)) return held;
      return { checkpoint, timestampMs, candles: read.data.value.candles };
    },
    ...indexedPoolPolling(FLOW_POLL_MS),
  }, useAppQueryClient());
  // The page is from before the stream last began. One read asks for what lies between, whatever it answers: after it, the poll does.
  const asked = useRef<string | null>(null);
  const behind = gap !== null && data != null && data.checkpoint < gap ? `${coin}@${gap}` : null;
  useEffect(() => {
    if (behind === null || behind === asked.current) return;
    const timer = setTimeout(() => {
      asked.current = behind;
      void refetch();
    }, spreadMs(CATCH_UP_MS, Date.now(), 1, 5));
    return () => clearTimeout(timer);
  }, [behind, refetch]);
  return coin === null || (isError && !data) ? null : isPending ? undefined : data;
}

export type PoolDay = Readonly<{ asOf: number; usd: string | null; partial: boolean }>;

/** SUI has no Home aggregate, so its header takes the day's volume from the block's own page. Null for a page that does not cover the day. */
export function usePoolDay(coinType: string | null): PoolDay | null {
  const page = useFlowPage(coinType, "long");
  const now = useServingClock(coinType !== null);
  const day = page && now !== null ? pageDay(page, now) : null;
  return page && day ? { asOf: page.timestampMs, ...day } : null;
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

/** A time of day on the viewer's clock. */
const clockTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format;

/** A move this old is of other five minutes. */
const FIVE_MINUTE_FRAME_MS = 60_000;

type Shown = Readonly<{ read: ChartPriceUpdate; price: string; checkpoint: number }>;
/** The pool's price while live data stands behind it, and the checkpoint it is from. */
function shownPrice(read: ChartPriceRead | null): Shown | null {
  const checkpoint = read?.provenance.checkpoint ?? null;
  return !read || read.price === null || read.behindFence || read.retained || checkpoint === null ? null : { read, price: read.price, checkpoint };
}

/**
 * The five-minute move in dollars, like every other tile, from the coin's own live frame. A coin that nobody has traded
 * for a minute has no such frame: its move is then of the pool's own coin, and says so.
 */
function useFiveMinuteMove({ stats, shown, page, heard, now }: Readonly<{
  stats: LiveCoinStats | null; shown: Shown | null; page: FlowPage | null | undefined; heard: Heard; now: number | null;
}>): Pick<FlowReading, "move" | "moveIn"> {
  const currency = useCoinPriceCurrency();
  if (stats && now !== null && frameMoves(stats, shown, heard, now)) {
    const move = streamedMove(stats, stats.windows["5m"].changeBps, shown?.read ?? null, currency, now, FIVE_MINUTE_FRAME_MS);
    if (move !== null) return { move };
  }
  if (page === undefined || now === null) return { move: undefined };
  const move = fiveMinuteMove(page, shown, heard, now);
  const inDollars = !currency?.quoteType || dollarCoin(currency.quoteType);
  return { move, ...(move !== null && !inDollars && { moveIn: currency.quoteSymbol }) };
}

/**
 * What `CoinFlow` draws: the moves the page's period tiles show, the five-minute one, and each window's two sides. Two
 * small reads a coin, shared with every other caller on the page.
 */
export function useCoinFlow({ coinType, pools, returns, read, pressure, stats, listed = null }: Readonly<{
  coinType: string | null;
  /** A listed coin's pools, whose record starts when we began to follow them. Null for a Blast launch, whose record is its whole life. */
  pools: readonly string[] | null;
  returns: CoinReturns;
  /** The pool's live price as its candles write it. */
  read: ChartPriceRead | null;
  pressure: Parameters<typeof flowSides>[0]["day"]; stats: LiveCoinStats | null;
  /** A listed coin's other counts, for a day the candles do not cover. */
  listed?: Parameters<typeof flowSides>[0]["listed"];
}>): CoinFlowModel {
  const heard = useHeardTrades(coinType, pools);
  const short = useFlowPage(coinType, "short", heard.gap);
  const long = useFlowPage(coinType, "long", heard.gap);
  const now = useServingClock(coinType !== null || stats !== null);
  const five = useFiveMinuteMove({ stats, shown: shownPrice(read), page: short, heard, now });
  const counts = now === null ? null : flowOf({ short, long }, heard, now, pools === null);
  return Object.fromEntries(FLOW_WINDOWS.map((window): [FlowWindow, FlowReading] => {
    const move = window === "5m" ? five : { move: returns.before?.includes(window) ? null : returns[window] };
    if (now === null || counts === null) return [window, { ...move, trades: coinType === null ? null : undefined }];
    const { trades, pressure: sides, lastTrades, upTo } = flowSides({ window, counts: counts[window], stats, heard, day: pressure, listed, now });
    return [window, { ...move, trades, dollars: sides && dollarsOf(sides), lastTrades, ...(upTo !== undefined && { upTo: clockTime(upTo) }) }];
  })) as CoinFlowModel;
}
