import { createContext, useContext, useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TradeMinUsd } from "@blast/core/modules/launchpad-contract/trade-sizes.ts";
import { readPoolTrades, type SizedTradesPage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSmartMoney } from "#web/components/social/bonding/use-smart-money.ts";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { ChartCoin } from "#web/components/charts/kline/chart-coin.ts";
import { canPriceLevels, LEVEL_WINDOW, withLevelHistory, tradeLevels, type LevelMarket, type Trade } from "#web/components/charts/kline/trade-levels.ts";
import { useSizedTrades, type TradesFrom } from "#web/components/charts/kline/sized-trades.ts";
import type { TradePlace } from "#web/components/blast-ui/blocks/coin/wallet-tags.ts";
import { useCirculating } from "./chart-market-cap.ts";
import { useTraderSwitch } from "./use-trader-groups.ts";
import { levelStream } from "./level-stream.ts";
import { atCheckpoint, BEHIND_RETRY_MS } from "../blast-infra-browser.ts";
import { LIVE_POLL_MS } from "../use-market-poll.ts";
import { saveChartPreference, useChartPreference } from "./chart-preferences.ts";

export const LevelControls = createContext<ReturnType<typeof useTradeLevels>>(null);

async function levelHistory(pool: string, expected: ExpectedDeployment | null, signal: AbortSignal, through: number) {
  const message = "Trade averages unavailable";
  const read = await readIndexedPool(message, signal, market =>
    readPoolTrades(pool, { limit: LEVEL_WINDOW }, atCheckpoint({ ...market, expected }, through || null)));
  if (read.status !== "fresh" || read.provenance.checkpoint === null || read.provenance.checkpoint < through || read.data.kind === "refused") throw new PublicError(message, { code: "service_unavailable" });
  return { trades: read.data.value.trades, checkpoint: read.provenance.checkpoint };
}

function initialDisplay(saved: string | null, savedAverages: string | null, legacySmart: string | null) {
  const migrated = savedAverages === "" && [saved, legacySmart].includes("on");
  // Older charts could save selected filters with both outputs off. Recover their markers.
  const selected = saved === "on" || !legacySmart || legacySmart === "on";
  const restore = selected && !migrated && savedAverages !== "on";
  return { restore };
}

type Levels = ReturnType<typeof tradeLevels>;

/** The levels of the groups that are on. `recent` is over the pool's latest swaps; `whalesSince` is missing without the coin's big trades. */
function foundLevels(recent: Levels | null, whales: Levels | null, whalesSince: number | null | undefined, on: Readonly<{ whale: boolean; smart: boolean }>) {
  if (!recent && !whales) return null;
  return {
    levels: [
      ...on.whale && whales ? whales.levels.filter(level => level.group === "Whale") : [],
      ...on.smart && recent ? recent.levels.filter(level => level.group === "Smart Money") : [],
    ],
    ...(recent && { sample: recent.sample }),
    ...(whalesSince !== undefined && { whalesSince }),
  };
}

/** The coin's trades that have a place on the chart. One on another pool may be paid in another coin, so it has one only by its dollars. */
function placedTrades(trades: SizedTradesPage["trades"] = [], pools: readonly string[] = [], { quoteUsd, coins }: Pick<LevelMarket, "quoteUsd" | "coins">): Trade[] {
  const inDollars = !!quoteUsd && !!coins;
  const charted = new Set(pools);
  return trades.flatMap((trade): Trade[] => {
    if (charted.has(trade.poolKey)) return [trade];
    return inDollars && trade.volumeUsd !== null ? [{ ...trade, otherPool: true }] : [];
  });
}

/** The size whales are looked for in, over the coin's whole history. The indexer's label decides which trades are whales. */
const WHALE_READ_SIZE = 500 satisfies TradeMinUsd;

/**
 * Whale and Smart Money levels and markers. Both look at the pool's latest 100 swaps: Smart Money is the wallets of the
 * site's list, a whale is the indexer's label, whatever the trade's size. Older whales come from the coin's own list of
 * big trades, where it has one.
 */
export function useTradeLevels({ pool, from, expected, ...market }: LevelMarket & Readonly<{
  pool: string | null;
  /** Where the coin's big trades are read; null for a coin whose trades carry no whale label there. */
  from: TradesFrom | null;
  expected: ExpectedDeployment | null;
}>) {
  const { quoteUsd, quoteDecimals, memeDecimals, marketCap } = market;
  const circulating = useCirculating();
  const saved = useChartPreference("large-trades");
  const savedAverages = useChartPreference("average-levels");
  const [show, setShow] = useState<boolean>();
  // Older switches displayed lines automatically. Keep that choice until the first display edit.
  const legacySmart = useChartPreference("smart-money");
  const { restore } = initialDisplay(saved, savedAverages, legacySmart);
  const smart = useTraderSwitch("smart-money");
  const marks = useTraderSwitch("trader-marks", restore);
  const whale = useTraderSwitch("large-trades");
  const averages = {
    // Averages lead the display: on until the viewer turns them off.
    on: show ?? savedAverages !== "off",
    toggle(value: boolean) {
      if (value && restore && marks.on) saveChartPreference("trader-marks", "on");
      setShow(value);
      saveChartPreference("average-levels", value ? "on" : "off");
    },
  };
  const showMarks = marks.on;
  const { history, live, whales: liveWhales, pending } = useLevelHistory(whale.on || smart.on ? pool : null, expected);
  const big = useSizedTrades(from, WHALE_READ_SIZE, !!pool && whale.on);
  const { wallets, rule, list } = useSmartMoney(!!pool && smart.on);
  const smartWallets = useMemo(() => new Set(wallets?.flatMap(({ wallet }) => wallet ?? [])), [wallets]);
  const scale = { quoteUsd, coins: marketCap ? circulating : 1, quoteDecimals, memeDecimals, marketCap, showMarks };
  const recent = history ? tradeLevels(withLevelHistory(history.trades, history.checkpoint, live), scale, smartWallets) : null;
  const known = history || big.trades ? [...liveWhales, ...history?.trades ?? [], ...placedTrades(big.trades, from?.pools, scale)] : null;
  const whales = known && tradeLevels(known, scale, undefined, Infinity);
  const result = foundLevels(recent, whales, big.reachMs, { whale: whale.on, smart: smart.on });
  function rememberDisplay(action: (enabled: boolean) => void) {
    return (enabled: boolean) => {
      if (restore && marks.on) saveChartPreference("trader-marks", "on");
      if (!savedAverages && show === undefined) averages.toggle(averages.on);
      action(enabled);
    };
  }
  const groups = { smart: { ...smart, toggle: rememberDisplay(smart.toggle), list, rule }, marks };
  return pool ? { ...whale, toggle: rememberDisplay(whale.toggle), result: canPriceLevels(market) ? result : null, pending: pending || big.pending, groups, averages, place: placeOf(pool) } : null;
}

/** A whale trade is smaller on a curve than in a pool, so the words need to know which one is charted. */
function placeOf(pool: string): TradePlace {
  return pool.startsWith("blast_curve:") ? "curve" : "pool";
}

const NO_WHALES: readonly Trade[] = [];

/** The coin's live whales. Each pool has its own stream, so a coin that graduates keeps the ones its curve's stream brought. */
function useKeptWhales(pool: string | null, live: readonly Trade[]): readonly Trade[] {
  const coin = useContext(ChartCoin);
  const [kept, setKept] = useState({ coin, pool, live, earlier: NO_WHALES });
  if (kept.coin !== coin) setKept({ coin, pool, live, earlier: NO_WHALES });
  else if (kept.pool !== pool) setKept({ coin, pool, live, earlier: [...kept.live, ...kept.earlier].slice(0, LEVEL_WINDOW) });
  else if (kept.live !== live) setKept({ ...kept, live });
  return useMemo(() => [...live, ...kept.earlier], [live, kept.earlier]);
}

/** The pool's latest swaps, and its live trades after them. */
function useLevelHistory(pool: string | null, expected: ExpectedDeployment | null) {
  const network = expected?.network;
  const deployment = expected?.deployment;
  const stream = useMemo(() => levelStream(pool, network && deployment ? { network, deployment } : null), [pool, network, deployment]);
  const { through, trades: live, whales: poolWhales, live: listening } = useSyncExternalStore(stream.subscribe, stream.snapshot, stream.snapshot);
  const whales = useKeptWhales(pool, poolWhales);
  const client = useAppQueryClient();
  const polling = indexedPoolPolling(LIVE_POLL_MS);
  const query = useQuery({
    queryKey: ["coin-trade-levels", expected, pool],
    enabled: !!pool,
    queryFn: async ({ signal }) => {
      const first = await levelHistory(pool!, expected, signal, stream.snapshot().through);
      const fence = stream.snapshot().through;
      return first.checkpoint >= fence ? first : levelHistory(pool!, expected, signal, fence);
    },
    ...polling,
    refetchInterval: query => {
      if (query.state.status !== "success") return polling.refetchInterval(query);
      if (!query.state.data || query.state.data.checkpoint < through) return BEHIND_RETRY_MS;
      return listening ? false : polling.refetchInterval(query);
    },
  }, client);
  const behind = !!query.data && query.data.checkpoint < through;
  return { history: query.isError || behind ? undefined : query.data, live, whales, pending: query.isPending || (behind && !query.isError) };
}
