import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { readPoolTrades } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import { ChartLevels } from "#web/components/charts/kline/chart-coin.ts";
import { LEVEL_WINDOW, withLevelHistory, tradeLevels, type LevelMarket } from "#web/components/charts/kline/trade-levels.ts";
import { levelStream } from "./level-stream.ts";
import { atCheckpoint } from "../blast-infra-browser.ts";
import { LIVE_POLL_MS } from "../use-market-poll.ts";
import { saveChartPreference, useChartPreference } from "./chart-preferences.ts";
import styles from "./Chart.module.css";

const LevelControls = createContext<ReactNode>(null);
type Props = LevelMarket & Readonly<{ children: ReactNode; expected: ExpectedDeployment | null }>;

export function TradeLevelSettings() {
  return useContext(LevelControls);
}

export function TradeLevels({ enabled, pool, ...props }: Props & Readonly<{ enabled: boolean; pool: string | null }>) {
  if (!enabled) return props.children;
  return <CoinLevels {...props} pool={pool} />;
}

async function levelHistory(pool: string, expected: ExpectedDeployment | null, signal: AbortSignal, through: number) {
  const message = "Trade averages unavailable";
  const read = await readIndexedPool(message, signal, market =>
    readPoolTrades(pool, { limit: LEVEL_WINDOW }, atCheckpoint({ ...market, expected }, through || null)));
  if (read.status !== "fresh" || read.provenance.checkpoint === null || read.provenance.checkpoint < through || read.data.kind === "refused") throw new PublicError(message, { code: "service_unavailable" });
  return { trades: read.data.value.trades, checkpoint: read.provenance.checkpoint };
}

function CoinLevels({ children, pool, expected, quoteUsd, quoteDecimals, memeDecimals, marketCap }: Props & Readonly<{ pool: string | null }>) {
  const saved = useChartPreference("large-trades");
  const [picked, setPicked] = useState<boolean>();
  const on = picked ?? saved === "on";
  const { history, live, pending } = useLevelHistory(on ? pool : null, expected);
  const result = useMemo(() => {
    if (!on || !pool || !history) return null;
    return tradeLevels(withLevelHistory(history.trades, history.checkpoint, live), { quoteUsd, quoteDecimals, memeDecimals, marketCap });
  }, [on, live, history, pool, quoteUsd, quoteDecimals, memeDecimals, marketCap]);
  function toggle(value: boolean) {
    setPicked(value);
    saveChartPreference("large-trades", value ? "on" : "off");
  }
  const settings = <div className={styles.tradeLevels}>
    <div><strong>Large trades</strong><Switch aria-label="Large trades" checked={on} onCheckedChange={toggle} /></div>
    <span>Top 10% per side · Min. 2</span>
    {on && pool && <LevelSummary result={result} pending={pending} />}
  </div>;
  return <LevelControls value={settings}><ChartLevels value={result?.levels ?? null}>{children}</ChartLevels></LevelControls>;
}

function LevelSummary({ result, pending }: Readonly<{ result: ReturnType<typeof tradeLevels> | null; pending: boolean }>) {
  if (pending) return <SkeletonBox className={styles.levelLoading} />;
  if (!result) return <span>Trade averages unavailable</span>;
  return <>
    {result.levels.length ? result.levels.map(level => <div key={level.side}>
      <span>Avg of {level.count} {level.side}s</span><strong>{level.label}</strong>
    </div>) : <span>Waiting for more trades</span>}
    <span>Last {result.sample} {result.sample === 1 ? "trade" : "trades"}</span>
  </>;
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
    refetchInterval: query => listening && query.state.status === "success" ? false : polling.refetchInterval(query),
  }, client);
  const behind = !!query.data && query.data.checkpoint < through;
  const { refetch, isError, isFetching } = query;
  useEffect(() => {
    if (behind && !isFetching && !isError) void refetch();
  }, [behind, isFetching, isError, refetch]);
  return { history: isError || behind ? undefined : query.data, live, pending: query.isPending || (behind && !isError) };
}
