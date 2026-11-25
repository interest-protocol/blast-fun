"use client";

import { hashKey, replaceEqualDeep, useQuery, type QueryClient } from "@tanstack/react-query";
import { createContext, memo, useContext, useEffect, useEffectEvent, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";

import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { readPoolTrades } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { PRESALE_PAR_QUOTE_TYPES, quotePriceType } from "@blast/core/web/contracts/create.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import type { SocialExplorer } from "@blast/core/web/contracts/settings.ts";
import { exactAtoms, exactDecimal, exactText } from "@blast/core/web/exact-amount.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { ActivityAmount, CompactTradeList, CompactTradeRow, TradeListSkeleton, useTradeInspector, useTradeVisibility, type TradeRowState } from "#web/components/launchpad/activity/CompactTradeList.tsx";
import { WalletAddress } from "#web/components/launchpad/activity/WalletAddress.tsx";
import { createRecentTradeTape } from "#web/components/launchpad/activity/trade-tape.ts";
import { followLiveTrades, venueTradeRow, type VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { isHomeTradeUnderDollar } from "#web/components/launchpad/activity/small-trades.ts";
import { ChartTradeContext } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { NEW_POSTS_POLL_MS } from "#web/components/social/home/feed-freshness.ts";
import { atCheckpoint } from "#web/components/launchpad/blast-infra-browser.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { indexedPoolPolling, readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { PublicError } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import activityStyles from "#web/components/launchpad/activity/Activity.module.css";

const LIMIT = 10;

type TradeRead = Readonly<{
  rows: NonNullable<ReturnType<typeof poolTradeRow>>[];
  clockMs: number;
  checkpoint: number;
  receivedAt: number | null;
  streamed?: string;
}>;

function poolTradeRow(trade: ActivityRow, sale: SocialPresaleDetail["presale"]) {
  if ((trade.kind !== "venue_buy" && trade.kind !== "venue_sell") || trade.actor === null ||
      trade.amounts.meme === undefined || trade.amounts.quote === undefined) return null;
  // Preserve presale display valuation for par quotes whose shared tape has no USD stamp.
  const atPar = PRESALE_PAR_QUOTE_TYPES.includes(quotePriceType(sale.quote_type))
    ? exactAtoms(trade.amounts.quote, sale.quote_decimals) : null;
  const dollars = exactDecimal(trade.volumeUsd) ?? atPar;
  return {
    position: trade.position,
    timestampMs: trade.timestampMs,
    actor: trade.actor,
    digest: trade.digest,
    side: trade.kind === "venue_buy" ? "buy" as const : "sell" as const,
    tokens: trade.amounts.meme,
    quote: {
      quote_type: sale.quote_type,
      quote_symbol: sale.quote_symbol,
      quote_decimals: sale.quote_decimals,
      atoms: trade.amounts.quote.toString(),
      usd: dollars ? exactText(dollars) : null,
      usd_complete: dollars !== null,
    },
  };
}

const TRADES_UNAVAILABLE = "Trades couldn’t load";

async function readPoolRows(poolKey: string, sale: SocialPresaleDetail["presale"], signal: AbortSignal, wanted: number | null): Promise<TradeRead> {
  const read = await readIndexedPool(TRADES_UNAVAILABLE, signal, (market) =>
    readPoolTrades(poolKey, { limit: LIMIT * 2 }, atCheckpoint(market, wanted)),
  );
  if (read.status === "unavailable" || read.data.kind === "refused" || read.provenance.checkpoint === null) {
    throw new PublicError(TRADES_UNAVAILABLE, { code: "service_unavailable" });
  }
  return {
    rows: read.data.value.trades.flatMap((trade) => trade.kind === "swap" ? poolTradeRow(venueTradeRow(trade, poolKey as VenuePoolKey), sale) ?? [] : []),
    clockMs: read.provenance.timestampMs ?? 0,
    checkpoint: read.provenance.checkpoint,
    receivedAt: null,
  };
}

function checkpointOf(position: string) {
  return Number(position.split(":", 1)[0]);
}

function createSaleTape(client: QueryClient, key: readonly string[]) {
  const hash = hashKey(key);
  return createRecentTradeTape({
    state() {
      const read = client.getQueryData<TradeRead>(key);
      return read ? { rows: read.rows, quiet: false } : null;
    },
    subscribe(sync) {
      return client.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && event.query.queryHash === hash) sync();
      });
    },
  }, LIMIT);
}

function useSaleTradeFeed(sale: SocialPresaleDetail["presale"], poolKey: string | null, ready: boolean) {
  const { presale_id: presaleId } = sale;
  const client = useAppQueryClient();
  const key = useMemo(() => poolKey ? [...queryKeys.home.presaleTrades(presaleId), poolKey] : queryKeys.home.presaleTrades(presaleId), [presaleId, poolKey]);
  const wanted = useRef<number | null>(null);
  const enabled = ready && poolKey !== null;
  const { data, isError, isPending, refetch } = useQuery<TradeRead>({
    queryKey: key,
    ...indexedPoolPolling(NEW_POSTS_POLL_MS),
    enabled,
    async queryFn({ signal }) {
      if (!poolKey) throw new PublicError(TRADES_UNAVAILABLE, { code: "not_found" });
      const fence = wanted.current;
      const read = await readPoolRows(poolKey, sale, signal, fence);
      if (wanted.current === fence && read.checkpoint >= (fence ?? -1)) wanted.current = null;
      return read;
    },
    structuralSharing(oldData, newData) {
      const previous = oldData as TradeRead | undefined;
      const next = newData as TradeRead;
      if (!previous || next.streamed && next.streamed !== previous.streamed) return replaceEqualDeep(previous, next);
      if (previous.checkpoint > next.checkpoint || previous.clockMs > next.clockMs) return previous;
      // A snapshot can finish while a newer confirmed trade is already on screen.
      const snapshotPositions = new Set(next.rows.map(({ position }) => position));
      const ahead = previous.streamed ? previous.rows.filter(({ position }) =>
        checkpointOf(position) > next.checkpoint && !snapshotPositions.has(position),
      ) : [];
      const rows = ahead.length
        ? [...next.rows, ...ahead].sort((a, b) => compareEventCursors(b.position, a.position)).slice(0, Math.max(LIMIT, next.rows.length))
        : next.rows;
      return replaceEqualDeep(previous, {
        ...next,
        rows,
        streamed: previous.streamed,
        receivedAt: rows[0] && rows[0].position === previous.rows[0]?.position
          ? previous.receivedAt ?? next.receivedAt
          : next.receivedAt,
      });
    },
    refetchOnReconnect: false,
  }, client);

  const poolRow = useEffectEvent((trade: ActivityRow) => {
    const row = poolTradeRow(trade, sale);
    if (!row) return true;
    if (document.hidden) return false;
    client.setQueryData<TradeRead>(key, (previous) => {
      const known = previous?.rows ?? [];
      if ((previous && checkpointOf(row.position) <= previous.checkpoint) || known.some((item) => item.position === row.position)) return previous;
      const newer = !known[0] || compareEventCursors(row.position, known[0].position) > 0;
      const streamed = previous?.streamed;
      return {
        rows: [row, ...known].sort((a, b) => compareEventCursors(b.position, a.position)).slice(0, Math.max(LIMIT, known.length)),
        clockMs: previous?.clockMs ?? 0,
        checkpoint: previous?.checkpoint ?? -1,
        receivedAt: newer ? performance.now() : previous?.receivedAt ?? null,
        streamed: !streamed || compareEventCursors(row.position, streamed) > 0 ? row.position : streamed,
      };
    });
    return false;
  });
  useEffect(() => {
    if (!enabled || !poolKey) return;
    const hub = tabMarketStream();
    if (!hub) return;
    return followLiveTrades({
      hub,
      launchId: presaleId,
      pools: [poolKey],
      expected: null,
      feed: {
        addLive: (trade) => poolRow(trade),
        readThrough: () => {
          const checkpoint = client.getQueryData<TradeRead>(key)?.checkpoint ?? -1;
          return checkpoint >= 0 ? checkpoint : null;
        },
        async refresh(_, checkpoint) {
          if (document.hidden) return false;
          wanted.current = Math.max(wanted.current ?? -1, checkpoint ?? -1);
          const result = await refetch({ cancelRefetch: false });
          return !result.error;
        },
      },
      onState: () => {},
      schedule: (run, ms) => {
        const timer = window.setTimeout(run, ms);
        return () => window.clearTimeout(timer);
      },
      now: Date.now,
      random: Math.random,
    });
  }, [client, enabled, key, poolKey, presaleId, refetch]);

  const loading = !ready || (enabled && isPending);
  return useMemo(() => ({ data, loading, refetch, key, enabled, isError }), [data, loading, refetch, key, enabled, isError]);
}

const SaleTradeRead = createContext<ReturnType<typeof useSaleTradeFeed> | null>(null);

export function SaleTradeFeed({ sale, poolKey, ready, children }: Readonly<{ sale: SocialPresaleDetail["presale"]; poolKey: string | null; ready: boolean; children: ReactNode }>) {
  const read = useSaleTradeFeed(sale, poolKey, ready);
  const { data } = read;
  const chart = useMemo(() => {
    const row = data?.rows[0];
    const quote = row?.quote;
    return {
      // The chart projects pool swaps from its own stream subscription.
      poolKey: null,
      placement: "headline" as const,
      trade: row ? {
        cursor: row.position,
        timestampMs: row.timestampMs,
        side: row.side,
        quoteAmount: BigInt(row.quote.atoms),
      } : null,
      receivedAt: data?.receivedAt ?? null,
      decimals: quote?.quote_symbol ? quote.quote_decimals : null,
      symbol: quote?.quote_symbol ?? "",
      quoteType: quote?.quote_type,
      tradeUsd: quote?.usd_complete ? quote.usd : null,
    };
  }, [data]);
  return <SaleTradeRead value={read}>
    <ChartTradeContext value={chart}>{children}</ChartTradeContext>
  </SaleTradeRead>;
}

export const SaleTrades = memo(function SaleTrades({ sale }: Readonly<{ sale: SocialPresaleDetail["presale"] }>) {
  const read = useContext(SaleTradeRead);
  const client = useAppQueryClient();
  const key = read?.key;
  const tape = useMemo(() => createSaleTape(client, key ?? queryKeys.home.presaleTrades(sale.presale_id)), [client, key, sale.presale_id]);
  const { rows: recent, entering, leaving, slide } = useSyncExternalStore(tape.subscribe, tape.snapshot, tape.serverSnapshot);
  const { hold } = tape;
  const { explorer } = useDevicePrefs();
  const data = read?.data;
  const rows = recent.length ? recent : data?.rows.slice(0, LIMIT) ?? [];
  const visibility = useTradeVisibility(rows, data?.rows, (row) => isHomeTradeUnderDollar(row.quote));

  if (!read) return null;
  const { loading, refetch, enabled, isError } = read;
  if (loading) return <TradeListSkeleton count={LIMIT} />;
  if (!data || (isError && rows.length === 0)) return <EmptyState action={enabled ? <Button onClick={() => void refetch()} size="sm">Try again</Button> : undefined} role="alert" title={TRADES_UNAVAILABLE} />;
  if (!rows.length) return <EmptyState title="No swaps indexed yet" />;

  return <>
    {isError && <p className={activityStyles.note} role="status">Trade history couldn’t refresh. Showing last confirmed trades.</p>}
    <CompactTradeList visibility={visibility} entering={entering} leaving={leaving} slide={slide} hold={hold}>
      {(row, state) => <SaleTradeRow key={row.position} row={row} sale={sale} explorer={explorer} {...state} />}
    </CompactTradeList>
  </>;
});

const SaleTradeRow = memo(function SaleTradeRow({ row, sale, explorer, ...state }: TradeRowState & Readonly<{
  row: TradeRead["rows"][number];
  sale: SocialPresaleDetail["presale"];
  explorer: SocialExplorer;
}>) {
  const onInspect = useTradeInspector();
  const { actor, quote } = row;

  return <CompactTradeRow
    {...state}
    side={row.side}
    trader={<WalletAddress address={actor} label="trader address" onInspect={onInspect}>{shortAddress(actor)}</WalletAddress>}
    profile={null}
    timestampMs={row.timestampMs}
    tokens={<ActivityAmount amount={row.tokens} decimals={sale.sale_decimals ?? null} symbol={sale.symbol} coinType={sale.sale_token} iconUrl={sale.icon_url} compact iconOnly onInspect={onInspect} />}
    quote={<ActivityAmount amount={BigInt(quote.atoms)} decimals={quote.quote_decimals} symbol={quote.quote_symbol} coinType={quote.quote_type} compact iconOnly onInspect={onInspect} />}
    digest={row.digest}
    explorer={explorer}
  />;
});
