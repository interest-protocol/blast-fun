"use client";

import { hashKey, replaceEqualDeep, useQuery, type QueryClient } from "@tanstack/react-query";
import { createContext, memo, useContext, useEffect, useEffectEvent, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";

import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { readPoolTrades } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { PresaleMarketTrade } from "@blast/core/modules/live/presale-market-frames.ts";
import { n } from "@blast/core/modules/presale/presentation.ts";
import { activityEntryId } from "@blast/core/modules/social/contracts/feed-entries.ts";
import { createQuoteOf, PRESALE_PAR_QUOTE_TYPES, quotePriceType } from "@blast/core/web/contracts/create.ts";
import type { HomeThreadPage } from "@blast/core/web/contracts/home.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import type { SocialExplorer } from "@blast/core/web/contracts/settings.ts";
import { exactAtoms, exactDecimal, exactText } from "@blast/core/web/exact-amount.ts";
import { shortAddress, usd } from "@blast/core/web/format.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { ActivityAmount, CompactTradeList, CompactTradeRow, TradeListSkeleton, useTradeInspector, useTradeVisibility, type TradeRowState } from "#web/components/launchpad/activity/CompactTradeList.tsx";
import { WalletAddress } from "#web/components/launchpad/activity/WalletAddress.tsx";
import { createRecentTradeTape } from "#web/components/launchpad/activity/trade-tape.ts";
import { followLiveTrades, venueTradeRow, type VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { isHomeTradeUnderDollar } from "#web/components/launchpad/activity/small-trades.ts";
import { ChartTradeContext } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { fetchHomeThread } from "#web/components/social/coin-home/home-client.ts";
import { actorName } from "#web/components/social/coin-home/home-model.ts";
import {
  browserGapTimers,
  hintedGap,
  NEW_POSTS_MIN_GAP_MS,
  NEW_POSTS_POLL_MS,
  type FreshnessHint,
} from "#web/components/social/home/feed-freshness.ts";
import { atCheckpoint } from "#web/components/launchpad/blast-infra-browser.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { readIndexedPool } from "#web/components/social/coins/indexed-pool-query.ts";
import { PublicError } from "#web/lib/errors.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { presaleFreshness } from "./presale-freshness.ts";
import { usePresaleMarketStream } from "./use-presale-market-stream.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
const LIMIT = 10;

function tradeRows(page: HomeThreadPage) {
  return page.participants.flatMap(({ actor, events }) =>
    (events ?? []).filter((event) => event.kind === "trade_buy" || event.kind === "trade_sell")
      .map((event) => ({ actor, event, position: event.activity_id })),
  ).sort((a, b) => compareEventCursors(b.position, a.position));
}

type TradeRead = Readonly<{
  rows: ReturnType<typeof tradeRows>;
  clockMs: number;
  checkpoint: number;
  receivedAt: number | null;
  streamed?: string;
  sharedPool: boolean;
}>;

function streamedRow(frame: Omit<PresaleMarketTrade, "type" | "presale_id">, sale: SocialPresaleDetail["presale"]): TradeRead["rows"][number] {
  const quote = frame.quote_type === sale.quote_type
    ? { symbol: sale.quote_symbol, decimals: sale.quote_decimals }
    : createQuoteOf(frame.quote_type);
  const dollars = exactDecimal(frame.usd);
  return {
    position: frame.cursor,
    actor: { type: "address", address: frame.actor, short: shortAddress(frame.actor) },
    event: {
      activity_id: frame.cursor,
      entry_id: activityEntryId(frame.cursor),
      kind: frame.kind,
      occurred_at_ms: frame.timestamp_ms,
      digest: frame.digest,
      tokens: frame.coin_atoms,
      quote: {
        quote_type: frame.quote_type,
        quote_symbol: quote?.symbol ?? null,
        quote_decimals: quote?.decimals ?? null,
        atoms: frame.quote_atoms,
        usd: dollars ? exactText(dollars) : null,
        usd_complete: dollars !== null,
      },
      has_why: false,
      refund: null,
    },
  };
}

function poolTradeRow(trade: ActivityRow, sale: SocialPresaleDetail["presale"]) {
  if ((trade.kind !== "venue_buy" && trade.kind !== "venue_sell") || trade.actor === null ||
      trade.amounts.meme === undefined || trade.amounts.quote === undefined) return null;
  // Preserve presale display valuation for par quotes whose shared tape has no USD stamp.
  const atPar = PRESALE_PAR_QUOTE_TYPES.includes(quotePriceType(sale.quote_type))
    ? exactAtoms(trade.amounts.quote, sale.quote_decimals) : null;
  return streamedRow({
    cursor: trade.position,
    timestamp_ms: trade.timestampMs,
    actor: trade.actor,
    digest: trade.digest,
    kind: trade.kind === "venue_buy" ? "trade_buy" : "trade_sell",
    coin_atoms: trade.amounts.meme.toString(),
    quote_atoms: trade.amounts.quote.toString(),
    quote_type: sale.quote_type,
    usd: trade.volumeUsd ?? (atPar ? exactText(atPar) : null),
  }, sale);
}

const TRADES_UNAVAILABLE = "Trades couldn’t load";

async function readPoolRows(poolKey: string, sale: SocialPresaleDetail["presale"], signal: AbortSignal, wanted: number | null): Promise<TradeRead | null> {
  const read = await readIndexedPool(TRADES_UNAVAILABLE, signal, (market) =>
    readPoolTrades(poolKey, { limit: LIMIT * 2 }, atCheckpoint(market, wanted)),
  ).catch((error: unknown) => {
    if (error instanceof PublicError && error.httpStatus === 404) return null;
    throw error;
  });
  if (!read) return null;
  if (read.status === "unavailable" || read.data.kind === "refused" || read.provenance.checkpoint === null) {
    throw new PublicError(TRADES_UNAVAILABLE, { code: "service_unavailable" });
  }
  return {
    rows: read.data.value.trades.flatMap((trade) => trade.kind === "swap" ? poolTradeRow(venueTradeRow(trade, poolKey as VenuePoolKey), sale) ?? [] : []),
    clockMs: read.provenance.timestampMs ?? 0,
    checkpoint: read.provenance.checkpoint,
    receivedAt: null,
    sharedPool: true,
  };
}

function checkpointOf(position: string) {
  return Number(position.split(":", 1)[0]);
}

function tradeArrival(previous: TradeRead | undefined, rows: TradeRead["rows"], hint?: FreshnessHint) {
  const head = rows[0];
  if (!head) return null;
  const latest = previous?.rows[0];
  const order = latest ? compareEventCursors(head.position, latest.position) : 1;
  if (order === 0 && previous?.receivedAt != null) return previous.receivedAt;
  if (order < 0 || !hint?.trade || document.hidden) return null;
  // A poll can paint the trade before its hint is read. Only an indexed row can cue.
  const cursor = hint.trade.cursor;
  return (head.position === cursor || (order > 0 && rows.some((row) => row.position === cursor)))
    ? performance.now() : null;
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
  const { presale_id: presaleId, coin_type: coinType } = sale;
  const client = useAppQueryClient();
  const key = useMemo(() => poolKey ? [...queryKeys.home.presaleTrades(presaleId), poolKey] : queryKeys.home.presaleTrades(presaleId), [presaleId, poolKey]);
  const wanted = useRef<number | null>(null);
  const pending = useRef<FreshnessHint | undefined>(undefined);
  const hiddenAt = useRef(-Infinity);
  const { data, isPending, refetch } = useQuery<TradeRead>({
    queryKey: key,
    enabled: ready,
    async queryFn({ signal }) {
      const target = pending.current;
      const previous = client.getQueryData<TradeRead>(key);
      if (poolKey && previous?.sharedPool !== false) {
        const fence = wanted.current;
        const read = await readPoolRows(poolKey, sale, signal, fence);
        if (read && wanted.current === fence && read.checkpoint >= (fence ?? -1)) wanted.current = null;
        if (read) return read;
      }
      const latest = previous?.sharedPool ? undefined : previous?.rows[0];
      // Catch-up and fallback reads must also include trades already on screen.
      const checkpoint = Math.max(
        target?.trade?.checkpoint ?? -1,
        latest ? checkpointOf(latest.position) : -1,
      );
      const page = await fetchHomeThread(presaleId, "24h", null, signal, {
        at: checkpoint >= 0 ? checkpoint : undefined,
        exactTradeUsd: true,
      });
      if (!signal.aborted && pending.current === target) pending.current = undefined;
      const rows = tradeRows(page);
      const visibleHint = target && target.atMs > hiddenAt.current ? target : undefined;
      return { rows, clockMs: page.clock_ms, checkpoint: page.as_of.checkpoint, receivedAt: tradeArrival(previous, rows, visibleHint), sharedPool: false };
    },
    structuralSharing(oldData, newData) {
      const previous = oldData as TradeRead | undefined;
      const next = newData as TradeRead;
      if (!previous || previous.sharedPool !== next.sharedPool || next.streamed && next.streamed !== previous.streamed) return replaceEqualDeep(previous, next);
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
    refetchInterval: (query) => ready && poolKey && query.state.data?.sharedPool !== false ? pollInterval(NEW_POSTS_POLL_MS, query) : false,
    retryDelay: NEW_POSTS_MIN_GAP_MS,
  }, client);

  function append(row: TradeRead["rows"][number], sharedPool: boolean) {
    client.setQueryData<TradeRead>(key, (previous) => {
      if (previous && previous.sharedPool !== sharedPool) return previous;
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
        sharedPool,
      };
    });
  }

  const legacy = ready && (!poolKey || data?.sharedPool === false);
  usePresaleMarketStream(presaleId, (frame) => {
    if (frame.type === "presale_trade") append(streamedRow(frame, sale), false);
  }, undefined, legacy ? presaleId : null);

  const poolRow = useEffectEvent((trade: ActivityRow) => {
    const row = poolTradeRow(trade, sale);
    if (row && !document.hidden) append(row, true);
    return row === null;
  });
  useEffect(() => {
    if (!ready || !poolKey || legacy) return;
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
  }, [client, key, legacy, poolKey, presaleId, ready, refetch]);

  useEffect(() => {
    if (!legacy) return;
    let active = true;
    const gap = hintedGap(NEW_POSTS_MIN_GAP_MS, browserGapTimers(), refresh);

    function refresh(hint?: FreshnessHint) {
      if (!active || document.hidden) return;
      const streamed = client.getQueryData<TradeRead>(key)?.streamed;
      if (hint?.trade && streamed && compareEventCursors(hint.trade.cursor, streamed) <= 0) return;
      const queued = pending.current?.trade;
      if (hint?.trade && (!queued || compareEventCursors(hint.trade.cursor, queued.cursor) > 0)) {
        pending.current = hint;
      }
      if (!gap.admit(hint)) return;
      const target = pending.current;
      const joined = client.getQueryState(key)?.fetchStatus === "fetching";
      void refetch({ cancelRefetch: false }).then(() => {
        const missed = pending.current;
        if (missed?.trade && (joined || missed !== target)) refresh(missed);
      });
    }

    // The query performs the first read. Leave room for any catch-up or trade signal.
    gap.admit();
    const source = presaleFreshness("presale-trades", NEW_POSTS_POLL_MS, presaleId, coinType);
    const off = source.subscribe(refresh);
    function clearHiddenCue() {
      if (!document.hidden) return;
      hiddenAt.current = Date.now();
      gap.cancel();
    }
    document.addEventListener("visibilitychange", clearHiddenCue);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", clearHiddenCue);
      off();
      gap.cancel();
    };
  }, [client, coinType, key, legacy, presaleId, refetch]);

  return useMemo(() => ({ data, isPending, refetch, key }), [data, isPending, refetch, key]);
}

const SaleTradeRead = createContext<ReturnType<typeof useSaleTradeFeed> | null>(null);

export function SaleTradeFeed({ sale, poolKey, ready, children }: Readonly<{ sale: SocialPresaleDetail["presale"]; poolKey: string | null; ready: boolean; children: ReactNode }>) {
  const read = useSaleTradeFeed(sale, poolKey, ready);
  const { data } = read;
  const chart = useMemo(() => {
    const event = data?.rows[0]?.event;
    const quote = event?.quote;
    return {
      // The chart projects pool swaps from its own stream subscription.
      poolKey: null,
      placement: "headline" as const,
      trade: event ? {
        cursor: event.activity_id,
        timestampMs: event.occurred_at_ms,
        side: event.kind === "trade_buy" ? "buy" as const : "sell" as const,
        quoteAmount: BigInt(quote?.atoms ?? 0),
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
  const visibility = useTradeVisibility(rows, data?.rows, (row) => isHomeTradeUnderDollar(row.event.quote));

  if (!read) return null;
  const { isPending, refetch } = read;
  if (isPending) return <TradeListSkeleton count={LIMIT} />;
  if (!data) return <EmptyState action={<Button onClick={() => void refetch()} size="sm">Try again</Button>} role="alert" title="Trades couldn’t load" />;
  if (!rows.length) return <EmptyState title={data.sharedPool ? "No swaps indexed yet" : "No trades in the last 24 hours"} />;

  return <CompactTradeList visibility={visibility} entering={entering} leaving={leaving} slide={slide} hold={hold}>
    {(row, state) => <SaleTradeRow key={row.position} row={row} sale={sale} explorer={explorer} {...state} />}
  </CompactTradeList>;
});

const SaleTradeRow = memo(function SaleTradeRow({ row: { actor, event }, sale, explorer, ...state }: TradeRowState & Readonly<{
  row: TradeRead["rows"][number];
  sale: SocialPresaleDetail["presale"];
  explorer: SocialExplorer;
}>) {
  const onInspect = useTradeInspector();
  const quote = event.quote;
  const payment = quote?.quote_symbol && quote.quote_decimals !== null
    ? <ActivityAmount amount={BigInt(quote.atoms)} decimals={quote.quote_decimals} symbol={quote.quote_symbol} coinType={quote.quote_type} compact iconOnly onInspect={onInspect} />
    : quote?.usd != null ? usd(n(quote.usd), 2) : null;

  return <CompactTradeRow
    {...state}
    side={event.kind === "trade_buy" ? "buy" : "sell"}
    trader={actor.type === "address" ? <WalletAddress address={actor.address} label="trader address" onInspect={onInspect}>{actor.short}</WalletAddress> : actorName(actor)}
    profile={actor.type === "account" ? { callsign: actor.callsign, avatarUrl: actor.avatar_url } : null}
    timestampMs={event.occurred_at_ms}
    tokens={<ActivityAmount amount={event.tokens == null ? undefined : BigInt(event.tokens)} decimals={sale.sale_decimals ?? null} symbol={sale.symbol} coinType={sale.sale_token} iconUrl={sale.icon_url} compact iconOnly onInspect={onInspect} />}
    quote={payment}
    digest={event.digest}
    explorer={explorer}
  />;
});
