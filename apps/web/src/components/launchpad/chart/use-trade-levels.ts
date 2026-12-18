import { createContext, useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { readPoolTrades } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { canPriceLevels, LEVEL_WINDOW, withLevelHistory, tradeLevels } from "#web/components/charts/kline/trade-levels.ts";
import { useTraderGroups, useTraderSwitch } from "./use-trader-groups.ts";
import type { TraderMarket } from "./trader-groups.ts";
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

function initialDisplay(saved: string | null, savedAverages: string | null, legacySmart: string | null, legacyTop: string | null) {
  const migrated = savedAverages === "" && [saved, legacySmart, legacyTop].includes("on");
  // Older charts could save selected filters with both outputs off. Recover their markers.
  const selected = saved === "on" || [legacySmart, legacyTop].some(choice => !choice || choice === "on");
  const restore = selected && !migrated && savedAverages !== "on";
  return { restore };
}

export function useTradeLevels({ pool, expected, coin, ...market }: TraderMarket & Readonly<{
  coin?: string | null;
  pool: string | null;
  expected: ExpectedDeployment | null;
}>) {
  const { quoteUsd, quoteDecimals, memeDecimals, marketCap, quoteType } = market;
  const saved = useChartPreference("large-trades");
  const [focus, setFocus] = useState<string | null>(null);
  const savedAverages = useChartPreference("average-levels");
  const [show, setShow] = useState<boolean>();
  // Older switches displayed lines automatically. Keep that choice until the first display edit.
  const legacySmart = useChartPreference("smart-money");
  const legacyTop = useChartPreference("top-traders");
  const { restore } = initialDisplay(saved, savedAverages, legacySmart, legacyTop);
  const groups = useTraderGroups(pool && coin ? coin : null, market, restore);
  const averages = {
    // Averages lead the display: on until the viewer turns them off.
    on: show ?? (savedAverages !== "off" || (!groups && saved === "on")),
    toggle(value: boolean) {
      if (value && restore && groups?.marks.on) saveChartPreference("trader-marks", "on");
      setShow(value);
      saveChartPreference("average-levels", value ? "on" : "off");
    },
  };
  const large = useTraderSwitch("large-trades");
  const { on } = large;
  const showMarks = groups?.marks.on;
  const { history, live, pending } = useLevelHistory(on ? pool : null, expected);
  const result = useMemo(() => {
    if (!on || !pool || !history) return null;
    return tradeLevels(withLevelHistory(history.trades, history.checkpoint, live), { quoteUsd, quoteDecimals, memeDecimals, marketCap, showMarks });
  }, [on, showMarks, live, history, pool, quoteUsd, quoteDecimals, memeDecimals, marketCap]);
  function rememberDisplay(action: (enabled: boolean) => void) {
    return (enabled: boolean) => {
      if (restore && groups?.marks.on) saveChartPreference("trader-marks", "on");
      if (!savedAverages && show === undefined) averages.toggle(averages.on);
      action(enabled);
    };
  }
  const priced = canPriceLevels(market);
  const settings = groups && { ...groups, priced: priced && !!quoteType,
    smart: { ...groups.smart, toggle: rememberDisplay(groups.smart.toggle) },
    top: { ...groups.top, toggle: rememberDisplay(groups.top.toggle) },
  };
  return pool ? { ...large, toggle: rememberDisplay(large.toggle), result: priced ? result : null, pending, groups: settings, averages, focus, setFocus } : null;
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
