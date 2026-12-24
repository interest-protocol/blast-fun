import { createContext, useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { readPoolTrades } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSmartMoney } from "#web/components/social/bonding/use-smart-money.ts";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { canPriceLevels, LEVEL_WINDOW, withLevelHistory, tradeLevels, type LevelMarket } from "#web/components/charts/kline/trade-levels.ts";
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

/** Whale and Smart Money levels and markers over the pool's latest 100 swaps: the indexer's whales, and the wallets of the site's Smart Money list. */
export function useTradeLevels({ pool, expected, ...market }: LevelMarket & Readonly<{
  pool: string | null;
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
  const { history, live, pending } = useLevelHistory(whale.on || smart.on ? pool : null, expected);
  const list = useSmartMoney(!!pool && smart.on);
  const smartWallets = useMemo(() => new Set(list.data?.wallets.flatMap(({ wallet }) => wallet ?? [])), [list.data]);
  const shown = { Whale: whale.on, "Smart Money": smart.on };
  const tape = pool && history ? tradeLevels(withLevelHistory(history.trades, history.checkpoint, live), { quoteUsd, coins: marketCap ? circulating : 1, quoteDecimals, memeDecimals, marketCap, showMarks }, smartWallets) : null;
  const result = tape && { sample: tape.sample, levels: tape.levels.filter(level => level.group && shown[level.group]) };
  function rememberDisplay(action: (enabled: boolean) => void) {
    return (enabled: boolean) => {
      if (restore && marks.on) saveChartPreference("trader-marks", "on");
      if (!savedAverages && show === undefined) averages.toggle(averages.on);
      action(enabled);
    };
  }
  // A list read once stays while a later read fails, so no mark blinks.
  const unread = list.isError ? "failed" as const : "loading" as const;
  const groups = { smart: { ...smart, toggle: rememberDisplay(smart.toggle), list: list.data ? "ready" as const : unread, rule: list.data?.smartRule }, marks };
  return pool ? { ...whale, toggle: rememberDisplay(whale.toggle), result: canPriceLevels(market) ? result : null, pending, groups, averages } : null;
}

function useLevelHistory(pool: string | null, expected: ExpectedDeployment | null) {
  const network = expected?.network;
  const deployment = expected?.deployment;
  const stream = useMemo(() => levelStream(pool, network && deployment ? { network, deployment } : null), [pool, network, deployment]);
  const { through, trades: live, live: listening } = useSyncExternalStore(stream.subscribe, stream.snapshot, stream.snapshot);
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
  return { history: query.isError || behind ? undefined : query.data, live, pending: query.isPending || (behind && !query.isError) };
}
