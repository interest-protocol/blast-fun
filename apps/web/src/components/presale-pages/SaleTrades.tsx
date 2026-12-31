"use client";

import { NOBODY, useFollowedNames } from "#web/components/charts/kline/followed-traders.ts";
import { useFillFilter, useInspection, usePublishTrades, useTradeSize } from "#web/components/launchpad/activity/trade-view.ts";
import { ChartLineIcon } from "#web/components/blast-ui/Icons.tsx";
import { hashKey, keepPreviousData, replaceEqualDeep, useQuery, type QueryClient } from "@tanstack/react-query";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { solidFresh } from "#web/components/launchpad/activity/solid-event.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PresaleMarketTrade } from "@blast/core/modules/live/presale-market-frames.ts";
import { activityEntryId } from "@blast/core/modules/social/contracts/feed-entries.ts";
import { SMALL_TRADE_USD } from "@blast/core/web/contracts/coin-market.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import type { HomeThreadPage } from "@blast/core/web/contracts/home.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import type { SocialExplorer } from "@blast/core/web/contracts/settings.ts";
import { exactAtoms, exactDecimal, exactText } from "@blast/core/web/exact-amount.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { compactTradeValue } from "#web/components/blast-ui/blocks/coin/trade-value.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { ChartPeopleTrades } from "#web/components/charts/kline/chart-people-trades.ts";
import { useKeepOwnTrades } from "#web/components/charts/kline/own-chart-trades.ts";
import type { PersonTrade } from "#web/components/charts/kline/people-bubbles.ts";
import { CompactTradeList, useTradeVisibility } from "#web/components/launchpad/activity/CompactTradeList.tsx";
import { TradeListSkeleton, TradeRow, type TradeRowFacts } from "#web/components/launchpad/activity/TradeRow.tsx";
import { FoundTrades, useSearchesTrades } from "#web/components/launchpad/activity/FoundTrades.tsx";
import { headsOf } from "#web/components/launchpad/activity/pad-trades.ts";
import { tradeDid, type TradeFacts } from "#web/components/launchpad/activity/trade-did.ts";
import { TradeListRequested } from "#web/components/launchpad/activity/trade-list-requested.ts";
import { useTradeFacts } from "#web/components/launchpad/activity/use-pad-trades.ts";
import { filledAt, tradeWorth } from "#web/components/launchpad/activity/trade-worth.ts";
import { ChartMarketCapSupply, type MarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { createRecentTradeTape } from "#web/components/launchpad/activity/trade-tape.ts";
import { isHomeTradeUnderDollar, listsWholeWindow, tradeFloor } from "#web/components/launchpad/activity/small-trades.ts";
import { ChartTradeContext } from "#web/components/launchpad/chart/chart-trade-context.ts";
import { fetchHomeThread } from "#web/components/social/coin-home/home-client.ts";
import {
  browserGapTimers,
  hintedGap,
  NEW_POSTS_MIN_GAP_MS,
  NEW_POSTS_POLL_MS,
  type FreshnessHint,
} from "#web/components/social/home/feed-freshness.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useSure } from "#web/components/launchpad/activity/name-age.ts";
import { presaleFreshness } from "./presale-freshness.ts";
import { usePresaleMarketStream } from "./use-presale-market-stream.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";


const LIMIT = 10;
const NO_TRADES = "No trades in the last 24 hours";

/** Whoever made it was named, and that no longer stands. The feed kept their wallet to itself. */
const GONE = { type: "gone" } as const;

function tradeRows(page: HomeThreadPage) {
  return page.participants.flatMap(({ actor, events }) =>
    (events ?? []).filter((event) => event.kind === "trade_buy" || event.kind === "trade_sell")
      .map((event) => ({ actor, event, position: event.activity_id })),
  ).sort((a, b) => compareEventCursors(b.position, a.position));
}

/** `streamed`: it came with a wallet alone, and nobody has said yet whose that is, or not for too long. */
type ReadRow = ReturnType<typeof tradeRows>[number] & Readonly<{ streamed?: true }>;
type TradeRead = Readonly<{
  rows: readonly ReadRow[];
  clockMs: number;
  checkpoint: number;
  receivedAt: number | null;
  /** When the server last said who made them. The stream brings wallets alone. */
  namedMs: number;
  streamed?: string;
  venue?: string;
  /** Whether the window holds any trade at all, dust included: the totals are never filtered. */
  traded: boolean;
  /** The read listed every event of the window (`listsWholeWindow`). */
  complete: boolean;
}>;

function streamedRow(frame: PresaleMarketTrade, sale: SocialPresaleDetail["presale"]): ReadRow {
  const quote = frame.quote_type === sale.quote_type
    ? { symbol: sale.quote_symbol, decimals: sale.quote_decimals }
    : createQuoteOf(frame.quote_type);
  const dollars = exactDecimal(frame.usd);
  return {
    position: frame.cursor,
    streamed: true,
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

/** A feed row as the chart marks it. */
function chartTrade({ actor, event, position }: ReadRow): PersonTrade {
  const identity = actor.type === "account"
    ? { address: null, profile: { callsign: actor.callsign, avatarUrl: actor.avatar_url } }
    : { address: actor.address };
  return {
    ...identity,
    id: position,
    timestampMs: event.occurred_at_ms,
    side: event.kind === "trade_buy" ? "buy" : "sell",
    usd: event.quote?.usd == null ? null : Number(event.quote.usd),
    // The card prints the market cap from it; the quote coin differs by trade, so its amount stays out.
    meme: event.tokens === null ? null : BigInt(event.tokens),
    labels: [],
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
  if (order < 0 || !hint?.trade?.timestampMs || !solidFresh(hint.trade.timestampMs, Date.now()) || document.hidden) return null;
  // A poll can paint the trade before its hint is read. Only an indexed row can cue.
  const cursor = hint.trade.cursor;
  return head.position === cursor ? performance.now() : null;
}

function createSaleTape(client: QueryClient, key: ReturnType<typeof queryKeys.home.presaleTrades>) {
  const hash = hashKey(key);
  return createRecentTradeTape({
    state() {
      const read = client.getQueryData<TradeRead>(key);
      return read ? { rows: read.rows, quiet: read.receivedAt === null } : null;
    },
    subscribe(sync) {
      return client.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && event.query.queryHash === hash) sync();
      });
    },
  }, LIMIT);
}

function useSaleTradeFeed(sale: SocialPresaleDetail["presale"], hideSmallTrades: boolean) {
  const { presale_id: presaleId, coin_type: coinType } = sale;
  const client = useAppQueryClient();
  // With the filter on, the server leaves dust out, so a burst of it cannot crowd the page's real trades off.
  const minUsd = hideSmallTrades ? SMALL_TRADE_USD : null;
  const key = useMemo(() => queryKeys.home.presaleTrades(presaleId, minUsd), [presaleId, minUsd]);
  const keepOwnTrades = useKeepOwnTrades(sale.sale_token);
  const pending = useRef<FreshnessHint | undefined>(undefined);
  const hiddenAt = useRef(-Infinity);
  const { data, error, errorUpdateCount, isPending, isPlaceholderData, refetch } = useQuery<TradeRead>({
    queryKey: key,
    async queryFn({ signal }) {
      const target = pending.current;
      const previous = client.getQueryData<TradeRead>(key);
      const latest = previous?.rows[0];
      // Catch-up and fallback reads must also include trades already on screen.
      const checkpoint = Math.max(
        target?.trade?.checkpoint ?? -1,
        latest ? checkpointOf(latest.position) : -1,
      );
      const page = await fetchHomeThread(presaleId, "24h", null, signal, {
        at: checkpoint >= 0 ? checkpoint : undefined,
        exactTradeUsd: true,
        minTradeUsd: minUsd ?? undefined,
      });
      if (!signal.aborted && pending.current === target) pending.current = undefined;
      const rows = tradeRows(page);
      const visibleHint = target && target.atMs > hiddenAt.current ? target : undefined;
      const traded = page.totals.buyers + page.totals.sellers > 0;
      const venue = rows[0]?.position === target?.trade?.cursor ? target?.trade?.venue : undefined;
      return { rows, clockMs: page.clock_ms, checkpoint: page.as_of.checkpoint, receivedAt: tradeArrival(previous, rows, visibleHint), traded, complete: listsWholeWindow(page), venue, namedMs: Date.now() };
    },
    structuralSharing(oldData, newData) {
      const previous = oldData as TradeRead | undefined;
      const next = newData as TradeRead;
      if (!previous || next.streamed) return replaceEqualDeep(previous, next);
      if (previous.checkpoint > next.checkpoint || previous.clockMs > next.clockMs) return previous;
      // A snapshot can finish while a newer confirmed trade is already on screen.
      const snapshotPositions = new Set(next.rows.map(({ position }) => position));
      const ahead = previous.streamed ? previous.rows.filter(({ position }) =>
        checkpointOf(position) > next.checkpoint && !snapshotPositions.has(position),
      ) : [];
      const rows = ahead.length
        ? [...next.rows, ...ahead].sort((a, b) => compareEventCursors(b.position, a.position)).slice(0, Math.max(LIMIT, next.rows.length))
        : next.rows;
      const head = rows[0]?.position;
      const previousHead = head !== undefined && head === previous.rows[0]?.position;
      const nextHead = head !== undefined && head === next.rows[0]?.position;
      return replaceEqualDeep(previous, {
        ...next,
        rows,
        streamed: previous.streamed,
        venue: (nextHead ? next.venue : undefined) ?? (previousHead ? previous.venue : undefined),
        receivedAt: (previousHead ? previous.receivedAt : null) ?? (nextHead ? next.receivedAt : null),
      });
    },
    // Switching the filter keeps the list on screen until the other read answers.
    placeholderData: keepPreviousData,
    refetchOnReconnect: false,
    refetchInterval: false,
    retryDelay: NEW_POSTS_MIN_GAP_MS,
  }, client);

  usePresaleMarketStream(presaleId, (frame, historical) => {
    if (frame.type !== "presale_trade") return;
    const row = streamedRow(frame, sale);
    // The list hides small trades; the viewer's own still mark their chart.
    keepOwnTrades([chartTrade(row)]);
    client.setQueryData<TradeRead>(key, (previous) => {
      const known = previous?.rows ?? [];
      if ((previous && checkpointOf(frame.cursor) <= previous.checkpoint) || known.some((row) => row.position === frame.cursor)) return previous;
      const newer = !known[0] || compareEventCursors(frame.cursor, known[0].position) > 0;
      const streamed = previous?.streamed;
      const latest = !streamed || compareEventCursors(frame.cursor, streamed) > 0 ? frame.cursor : streamed;
      // A tiny trade, or dust while filtered, never takes a row: it only marks the trade seen, so its hint asks for no read.
      // A tiny trade never shows, at any size, so only dust marks the window as traded.
      if (isHomeTradeUnderDollar(row.event.quote, tradeFloor(minUsd !== null))) {
        return previous && { ...previous, streamed: latest, traded: previous.traded || !isHomeTradeUnderDollar(row.event.quote, tradeFloor(false)) };
      }
      return {
        rows: [row, ...known].sort((a, b) => compareEventCursors(b.position, a.position)).slice(0, Math.max(LIMIT, known.length)),
        clockMs: previous?.clockMs ?? 0,
        namedMs: previous?.namedMs ?? 0,
        checkpoint: previous?.checkpoint ?? -1,
        receivedAt: newer
          ? !historical && !document.hidden && solidFresh(frame.timestamp_ms, Date.now()) ? performance.now() : null
          : previous?.receivedAt ?? null,
        streamed: latest,
        venue: newer ? frame.venue : previous?.venue,
        traded: true,
        complete: previous?.complete ?? false,
      };
    });
  });

  useEffect(() => {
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
  }, [client, coinType, key, presaleId, refetch]);

  // `failed`: this read failed since the page opened, so its controls are already on screen and a re-read waits
  // under them. Failures cached from an earlier visit do not count: a return still opens on the full skeleton.
  const [errorsAtOpen] = useState(errorUpdateCount);
  const failed = errorUpdateCount > errorsAtOpen;
  return useMemo(() => ({ data, error, failed, isPending, isPlaceholderData, refetch, key }), [data, error, failed, isPending, isPlaceholderData, refetch, key]);
}

const SaleTradeRead = createContext<(Omit<ReturnType<typeof useSaleTradeFeed>, "data"> & Readonly<{
  /** The feed's last read, as it may be told now (`toldRows`). */
  data: ToldRead | undefined;
  /** The trader has used the controls (the size menu or Try again), so a read with nothing to hold yet still waits under them. */
  touched: boolean;
  /** Reads again after a failure, keeping the controls on screen. */
  retry: () => void;
}>) | null>(null);

export function SaleTradeFeed({ sale, children }: Readonly<{ sale: SocialPresaleDetail["presale"]; children: ReactNode }>) {
  const { size } = useTradeSize();
  const view = useInspection();
  const hideSmallTrades = size > 0 && !view?.filters.find;
  const [opened] = useState(hideSmallTrades);
  const [touched, setTouched] = useState(false);
  if (hideSmallTrades !== opened && !touched) setTouched(true);
  const feed = useSaleTradeFeed(sale, hideSmallTrades);
  const { refetch } = feed;
  const retry = useCallback(() => {
    setTouched(true);
    void refetch();
  }, [refetch]);
  const named = useNamed(feed.data);
  const data = useMemo(() => feed.data && { ...feed.data, rows: toldRows(feed.data.rows, named) }, [feed.data, named]);
  const read = useMemo(() => ({ ...feed, data, touched, retry }), [feed, data, touched, retry]);
  const people = useMemo(() => data?.rows.flatMap(row => { const { actor, event } = row; return actor.type !== "gone" && !isHomeTradeUnderDollar(event.quote, tradeFloor(hideSmallTrades)) ? [chartTrade({ ...row, actor })] : []; }) ?? [],
    [data?.rows, hideSmallTrades]);
  const chart = useMemo(() => {
    // The Last-trade pill skips dust, as the trades list does.
    const row = data?.rows.find(({ event }) => !isHomeTradeUnderDollar(event.quote));
    const event = row?.event;
    const isHead = event?.activity_id === data?.rows[0]?.position;
    const quote = event?.quote;
    return {
      // Coin activity can span venues and cannot price a candle for a specific pool.
      poolKey: null,
      placement: "headline" as const,
      trade: row && event ? {
        cursor: event.activity_id,
        timestampMs: event.occurred_at_ms,
        side: event.kind === "trade_buy" ? "buy" as const : "sell" as const,
        quoteAmount: BigInt(quote?.atoms ?? 0),
        trader: traderOf(row),
      } : null,
      receivedAt: isHead ? data?.receivedAt ?? null : null,
      venue: isHead ? data?.venue : undefined,
      ...(event ? {
        decimals: quote?.quote_symbol ? quote.quote_decimals : null,
        symbol: quote?.quote_symbol ?? "",
        quoteType: quote?.quote_type,
      } : { decimals: sale.quote_decimals, symbol: sale.quote_symbol, quoteType: sale.quote_type }),
      tradeUsd: quote?.usd_complete ? quote.usd : null,
    };
  }, [data, sale.quote_decimals, sale.quote_symbol, sale.quote_type]);
  return <SaleTradeRead value={read}>
    <ChartTradeContext value={chart}><ChartPeopleTrades value={people}>{children}</ChartPeopleTrades></ChartTradeContext>
  </SaleTradeRead>;
}

/** Whether the names the last read gave its trades still stand. */
function useNamed(data: Pick<TradeRead, "namedMs"> | undefined): boolean {
  const at = data?.namedMs ?? 0;
  return useSure([at])(at);
}

/** A read's trades as they may be told now. Everything here that lists, searches or draws one reads these, so a name that no longer stands is on none, and nobody's is not known. */
function toldRows(rows: readonly ReadRow[], named: boolean): readonly SaleTradeEvent[] {
  return named ? rows : rows.map(row => row.actor.type === "account" ? { ...row, actor: GONE } : { ...row, streamed: true });
}

/** The sale's trades as they arrive, over the page's last read of them. */
function useSaleTape(presaleId: string) {
  const read = useContext(SaleTradeRead);
  const client = useAppQueryClient();
  const key = read?.key;
  const tape = useMemo(() => createSaleTape(client, key ?? queryKeys.home.presaleTrades(presaleId, null)), [client, key, presaleId]);
  const { rows: recent, leaving: gone, ...motion } = useSyncExternalStore(tape.subscribe, tape.snapshot, tape.serverSnapshot);
  const latest = read?.data?.rows, named = useNamed(read?.data);
  const rows = useMemo(() => recent.length ? toldRows(recent, named) : latest?.slice(0, LIMIT) ?? [], [recent, latest, named]);
  return { read, rows, leaving: gone && toldRows([gone], named)[0]!, ...motion };
}

/** Who the chart says traded last: their name, else their wallet, null once neither may be told. */
const traderOf = ({ actor }: SaleTradeEvent) => actor.type === "account" ? actor.callsign : actor.type === "address" ? actor.address : null;

/** Null where the feed names the trader instead. */
const saleWallet = ({ actor }: SaleTradeEvent) => actor.type === "address" ? actor.address : null;

/** What each trade was to its trader. A search reads its own. */
function useSaleFacts(rows: readonly SaleTradeEvent[], decimals: number | null) {
  const searching = useSearchesTrades(true), requested = useContext(TradeListRequested);
  const head = rows[0]?.position ?? null;
  const factsAt = useTradeFacts(useInspection()?.launch, requested && !searching, head, null, decimals);
  return { searching, factsOf: (row: SaleTradeEvent) => factsAt({ digest: row.event.digest, side: saleTradeSide(row), wallet: saleWallet(row), atoms: row.event.tokens ?? null }) };
}

/** Whom the viewer follows, by the names the sale's feed gives them. */
function useFollowedTraders() {
  const view = useInspection();
  return useFollowedNames(view?.audience.following ?? NOBODY, useContext(ChartPeopleTrades) ?? [], view?.filters.cohort === "following");
}

export const SaleTrades = memo(function SaleTrades({ sale }: Readonly<{ sale: SocialPresaleDetail["presale"] }>) {
  const { read, rows, entering, leaving, slide } = useSaleTape(sale.presale_id);
  const { explorer } = useDevicePrefs();
  const data = read?.data;
  const supply = useContext(ChartMarketCapSupply);
  const decimals = sale.sale_decimals ?? null;
  const { searching, factsOf } = useSaleFacts(rows, decimals);
  const facts = (row: SaleTradeEvent) => saleTradeFacts(row, sale, supply, explorer, factsOf(row));
  const following = useFollowedTraders();
  const inspect = useFillFilter(({ actor, event, position }: SaleTradeEvent) => ({
    id: position, address: actor.type === "address" ? actor.address : null,
    callsign: actor.type === "account" ? actor.callsign : undefined,
    timestampMs: event.occurred_at_ms, side: event.kind === "trade_buy" ? "buy" : "sell",
    usd: event.quote?.usd_complete ? event.quote.usd ?? null : null, atoms: event.tokens ?? null, decimals,
  }), following);
  usePublishTrades(searching ? null : rows, facts);
  const visibility = useTradeVisibility(rows, data?.rows, (row, floor) => isHomeTradeUnderDollar(row.event.quote, floor), inspect);

  if (!read) return null;
  if (searching) return <FoundTrades headOf={headsOf(rows, saleWallet)} explorer={explorer} sample={(data?.rows ?? rows).map(saleTradeUsd)}
    units={{ symbol: sale.symbol, decimals, quote: { symbol: sale.quote_symbol, decimals: sale.quote_decimals } }} />;
  const { error, failed, isPending, isPlaceholderData, retry, touched } = read;
  // The first read holds the list's place; once the controls showed (a failure) or were used, even a read with
  // nothing to hold waits under them, so an automatic re-read never swaps them for the skeleton.
  if (isPending && !touched && !failed) return <TradeListSkeleton count={LIMIT} />;
  const switching = isPlaceholderData || isPending;
  const failure = { retry, error };
  const view = saleTradesView(data, rows.length > 0, switching, visibility.hideSmallTrades);
  if (view === "quiet") return <EmptyState compact icon={<ChartLineIcon />} title={NO_TRADES} />;

  return <CompactTradeList visibility={visibility} filteredRead allSmall={data?.traded === true && data.complete} switching={switching}
    failure={view === "retry" ? failure : undefined} emptyTitle={NO_TRADES} entering={entering} leaving={leaving} slide={slide}
    side={saleTradeSide} usd={saleTradeUsd} did={row => !!factsOf(row)?.action} sample={(data?.rows ?? rows).map(saleTradeUsd)} columns={{ worth: tradeWorth(supply), symbol: sale.symbol }}>
    {(row, state) => <TradeRow key={row.position} {...state} {...facts(row)} />}
  </CompactTradeList>;
});

/**
 * What the Trades tab shows: the quiet window, or the list. A failed read shows in the list, with its retry. Any size
 * keeps the list too, and so does a window whose trades are all small, which are one tap away.
 */
function saleTradesView(data: ToldRead | undefined, listed: boolean, switching: boolean, hideSmallTrades: boolean): "quiet" | "retry" | "list" {
  if (!data) return switching ? "list" : "retry";
  return !listed && !switching && hideSmallTrades && !data.traded ? "quiet" : "list";
}

type SaleTradeEvent = Omit<ReadRow, "actor"> & Readonly<{ actor: ReadRow["actor"] | typeof GONE }>;
type ToldRead = Omit<TradeRead, "rows"> & Readonly<{ rows: readonly SaleTradeEvent[] }>;

const saleTradeSide = ({ event }: SaleTradeEvent) => event.kind === "trade_buy" ? "buy" as const : "sell" as const;
const saleTradeUsd = ({ event: { quote } }: SaleTradeEvent) => quote?.usd_complete ? quote.usd : null;

/** A home feed trade as the shared row reads it. The feed names an account or an address, never both. */
function saleTradeFacts(row: SaleTradeEvent, sale: SocialPresaleDetail["presale"], supply: MarketCapSupply | null | undefined, explorer: SocialExplorer, known: TradeFacts | null): TradeRowFacts {
  const { actor, event, position } = row, { quote } = event;
  const usd = saleTradeUsd(row), dollars = exactDecimal(usd);
  const coins = exactAtoms(event.tokens, sale.sale_decimals ?? null), paid = quote && exactAtoms(quote.atoms, quote.quote_decimals);
  const estimate = quote?.usd != null ? readableUsd(quote.usd) : "—";
  return {
    position, side: saleTradeSide(row), timestampMs: event.occurred_at_ms, digest: event.digest, explorer, usd, did: tradeDid(known, { usd: dollars, coins }),
    value: usd ? readableUsd(usd) : paid && quote.quote_symbol ? compactTradeValue(paid, quote.quote_symbol) : estimate,
    at: dollars && coins?.n ? filledAt(dollars, coins, supply) : null,
    coins: { atoms: event.tokens, decimals: sale.sale_decimals ?? null, symbol: sale.symbol },
    paid: quote?.quote_symbol ? { atoms: quote.atoms, decimals: quote.quote_decimals, symbol: quote.quote_symbol } : null,
    profile: actor.type === "account" ? { callsign: actor.callsign, avatarUrl: actor.avatar_url } : actor.type === "gone" || row.streamed ? undefined : null,
    wallet: actor.type === "address" ? actor.address : null,
  };
}
