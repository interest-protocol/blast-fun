"use client";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { indexedPoolPolling, readIndexedPool } from "./indexed-pool-query.ts";
import { atCheckpoint } from "#web/components/launchpad/blast-infra-browser.ts";
import { useChartPrice, type ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { ChartStream, type ChartStreamStatus } from "#web/components/launchpad/chart/chart-stream.ts";
import { chartTailRequest, readChartPool } from "#web/components/launchpad/chart/chart-client.ts";
import { afterChartSourceRead, allChartInterval, chartKey, chartRequest, initialChart, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { useCoinChartControls } from "#web/components/launchpad/chart/chart-preferences.ts";
import { ChartView, PRICE_HISTORY_UNAVAILABLE } from "#web/components/launchpad/chart/ChartView.tsx";
import { useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { PublicError, publicErrorMessage } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

const REFRESH_MS = 15_000;

async function readPoolChart(poolKey: string, controls: ChartControls, signal: AbortSignal, checkpoint: number | null) {
  // Align the read clock so viewers with the same controls share relay URLs.
  const readAt = Math.floor(Date.now() / REFRESH_MS) * REFRESH_MS;
  const read = await readIndexedPool(PRICE_HISTORY_UNAVAILABLE, signal, (market) => readChartPool(poolKey, controls, atCheckpoint(market, checkpoint), readAt));
  if (read.section.state === "unavailable") throw new PublicError(PRICE_HISTORY_UNAVAILABLE, { code: "service_unavailable" });
  return { ...read, readAt };
}

const SUI = { symbol: "SUI", decimals: 9 } as const;

/** What the chart says about its stream. A chart that streams nothing stays silent. */
const STREAM_TEXT: Readonly<Partial<Record<ChartStreamStatus, string>>> = {
  recovering: "Updating price history…",
  reconnecting: "Trade updates delayed.",
  unavailable: "Trade updates delayed.",
};

/**
 * One venue pool's candles: HTTP history from the pool-keyed market read, then the tab's market stream.
 * `market` is a pool the stream serves live: its open is `launchAt`, and history the page lacks is named.
 */
export function PoolChart({ poolKey, coinType, symbol, decimals, quote = SUI, initialControls, market, price, uncovered }: Readonly<{
  poolKey: string; coinType?: string; symbol: string; decimals: number;
  quote?: Readonly<{ symbol: string; decimals: number }>;
  initialControls: ChartControls;
  market?: Readonly<{ launchAt?: number }>;
  /** The current price the page shows beside the chart, held to the page's own rule; the chart's own price when absent. */
  price?: ChartPriceUpdate | null;
  /** Shown instead while the market read does not know this pool. */
  uncovered?: ReactNode;
}>) {
  const streams = market !== undefined;
  const plot = useRef<HTMLDivElement>(null);
  const { controls, ready, commit } = useCoinChartControls(true, initialControls, true, streams, false, () => {
    const width = plot.current?.querySelector("[data-coin-plot]")?.clientWidth || plot.current?.clientWidth;
    return allChartInterval(market?.launchAt, Date.now(), width);
  }, false);
  const currency = useCoinPriceCurrency();
  const key = `${poolKey}/${chartKey(controls)}`;
  const stream = useRef<ChartStream | null>(null);
  const recoveryCheckpoint = useRef<number | null>(null);
  const [state, setState] = useState(() => initialChart(key, true));
  const own = useChartPrice(poolKey);
  const latest = price === undefined ? own : price;
  const [streamState, setStreamState] = useState<{ key: string; status: ChartStreamStatus }>({ key, status: "connecting" });
  const status = streamState.key === key ? streamState.status : "connecting";
  const client = useAppQueryClient();
  const queryKey = ["pool-candles", poolKey, key] as const;
  const polling = indexedPoolPolling(REFRESH_MS);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => readPoolChart(poolKey, controls, signal, recoveryCheckpoint.current),
    ...polling,
    enabled: false,
  }, client);
  const load = useEffectEvent(async (checkpoint: number | null) => {
    recoveryCheckpoint.current = checkpoint;
    const result = await query.refetch({ cancelRefetch: false });
    if (result.error) throw result.error;
    if (!result.data) throw new PublicError(PRICE_HISTORY_UNAVAILABLE, { code: "service_unavailable" });
    return result.data;
  });
  const pollMs = useEffectEvent(() => {
    const state = client.getQueryState(queryKey);
    if (!state) return REFRESH_MS;
    const delay = polling.refetchInterval({ state });
    if (delay === false) return false;
    if (document.hidden) return delay;
    return Math.max(0, Math.max(state.dataUpdatedAt, state.errorUpdatedAt) + delay - Date.now());
  });
  const unknown = uncovered !== undefined && query.error instanceof PublicError && query.error.httpStatus === 404;
  useEffect(() => {
    if (!ready || unknown) return;
    const client = new ChartStream({
      pools: [poolKey], ...(coinType ? { coin: coinType } : {}), expected: null, migration: () => null,
      request: () => chartTailRequest(controls, Date.now()),
      load: (_, checkpoint) => load(checkpoint),
      pollMs: () => pollMs(), retryReadErrors: false,
      onStatus: (next) => { if (streams && stream.current === client) setStreamState({ key, status: next }); },
      onSection: (_, section) => {
        if (stream.current !== client) return;
        setState((previous) => afterChartSourceRead(previous.key === key ? previous : initialChart(key, true), key, "venue", section, null));
      },
    });
    stream.current = client;
    client.start();
    return () => {
      if (stream.current === client) stream.current = null;
      client.stop();
    };
  }, [poolKey, coinType, controls, key, ready, streams, unknown]);

  if (unknown) return uncovered;
  return <div ref={plot}><ChartView
    compact
    marketChart={streams}
    livePreset={streams}
    streamCurrent={status === "streaming"}
    source={{ curvePoolKey: null, venuePoolKey: poolKey, migration: null, expected: null, symbol, memeDecimals: decimals, quoteDecimals: quote.decimals, quoteSymbol: quote.symbol, launchAt: market?.launchAt }}
    state={state.key === key ? state : initialChart(key, true)}
    currentPrice={latest?.price ?? null}
    controls={controls}
    request={chartRequest(controls, query.data?.readAt ?? 0)}
    quoteUsd={currency?.quoteUsd}
    hidden={[]}
    pending={query.isFetching}
    updates={streams ? STREAM_TEXT[status] ?? null : null}
    diagnostic={query.error ? publicErrorMessage(query.error, PRICE_HISTORY_UNAVAILABLE) : undefined}
    onControls={commit}
    onToggle={() => {}}
    onRefresh={() => void stream.current?.refresh()}
  /></div>;
}
