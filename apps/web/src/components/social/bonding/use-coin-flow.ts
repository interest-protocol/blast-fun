import { useQuery, type Query } from "@tanstack/react-query";

import { readCoinCandles } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { FLOW_WINDOWS, type CoinFlowModel, type FlowDollars, type FlowReading, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { readOnReturn, spreadMs } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import { FLOW_PAGES, flowOf, pageDay, type FlowPage, type FlowPageName, type ListedDay } from "./coin-flow.ts";

/** A page is not asked for sooner than this, however long ago the last answer or message was. */
const SOONEST_MS = 1_000;

/**
 * When a page is next read: a period after its last try, or after the coin's last stream message, which says as much. The
 * period is spread by the tab's own last answer, so tabs that heard the same message do not ask together.
 */
export function flowPolling(everyMs: number, heardMs: number) {
  const polling = indexedPoolPolling(everyMs);
  return {
    ...polling,
    refetchOnWindowFocus: readOnReturn,
    refetchInterval: (query: Pick<Query, "state">) => {
      const wait = polling.refetchInterval(query);
      const { dataUpdatedAt, errorUpdatedAt } = query.state;
      const now = Date.now();
      const tried = Math.max(dataUpdatedAt, errorUpdatedAt);
      // The first read is on its way.
      if (wait === false || tried === 0) return wait;
      // A message from a clock ahead of this one is not from later than now.
      const heard = Math.min(heardMs, now);
      return Math.max(heard >= tried ? heard + Math.max(wait, spreadMs(everyMs, tried)) - now : tried + wait - now, SOONEST_MS);
    },
  };
}

/** One page of the coin's merged candles, across its pools and its graduation. The same address for every viewer, so the edge answers most of them. */
function useFlowPage(coinType: string | null, name: FlowPageName, heardMs = 0): FlowPage | null | undefined {
  const { interval, limit, everyMs } = FLOW_PAGES[name];
  const coin = coinKey(coinType);
  const queryKey = ["coin-flow", coin, interval];
  const { data, isPending, isError } = useQuery({
    queryKey,
    enabled: coin !== null,
    queryFn: async ({ signal, client }): Promise<FlowPage | null> => {
      const read = await readIndexedPool("Trades unavailable", signal, (market) => readCoinCandles(coin!, { interval, limit }, market));
      const { checkpoint, timestampMs } = read.provenance;
      const held = client.getQueryData<FlowPage | null>(queryKey) ?? null;
      if (read.status !== "fresh" || read.data.kind === "refused" || checkpoint === null || timestampMs === null) return held;
      const { candles } = read.data.value;
      // The page held stands, up to its own time, beside an answer that is no newer or that could not be filled.
      return held && (checkpoint <= held.checkpoint || candles.length === 0) ? held : { checkpoint, timestampMs, candles };
    },
    ...flowPolling(everyMs, heardMs),
  }, useAppQueryClient());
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

function dollarsOf({ bought, sold, buyers, sellers, unpriced }: Pressure): FlowDollars {
  return {
    bought, sold, boughtText: readableUsd(numberDecimal(bought)), soldText: readableUsd(numberDecimal(sold)),
    netText: netText(bought, sold), buyers, sellers, ...(unpriced && { unpriced }),
  };
}

/** A time of day on the viewer's clock. */
const clockTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format;

/** Nobody counts a coin without a pool, so it has nothing to wait for. */
const NOT_COUNTED: FlowReading = { move: null, trades: null };
const READING: FlowReading = { move: undefined, trades: undefined };

/**
 * What `CoinFlow` draws: for each window, the newest of the stream's message and two small reads a coin, which every
 * caller on the page shares. `listed`: what else a listed coin has for its day, null for a Blast launch.
 */
export function useCoinFlow({ coinType, stats, listed }: Readonly<{ coinType: string | null; stats: LiveCoinStats | null; listed: ListedDay | null }>): CoinFlowModel {
  // Only a message with windows stands in for a read: a listed coin's has none.
  const heardMs = stats && stats.windows["5m"].buys !== null ? stats.asOfMs : 0;
  const short = useFlowPage(coinType, "short", heardMs);
  const long = useFlowPage(coinType, "long", heardMs);
  const now = useServingClock(coinType !== null);
  const flow = now === null ? null : flowOf({ pages: { short, long }, stats, listed, now });
  return Object.fromEntries(FLOW_WINDOWS.map((window): [FlowWindow, FlowReading] => {
    if (coinType === null) return [window, NOT_COUNTED];
    if (!flow) return [window, READING];
    const { move, trades, pressure, lastTrades, upTo } = flow[window];
    return [window, { move, trades, dollars: pressure && dollarsOf(pressure), lastTrades, ...(upTo !== undefined && { upTo: clockTime(upTo) }) }];
  })) as CoinFlowModel;
}
