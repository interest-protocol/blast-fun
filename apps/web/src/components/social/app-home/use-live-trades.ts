"use client";

import { queryOptions, useQuery, type QueryState } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { APP_HOME_COLUMNS, type AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_TAPE_LIMIT, SOCIAL_HOME_ACTIVITY_STREAM_PATH, type HomeActivityStreamPage } from "@blast/core/modules/social/contracts/home.ts";
import { homeActivityStreamReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import { recheckFailed } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { ANSWER_TTL_MS, useTapeNames } from "../buy-alerts/tape-names.ts";
import { followingTapeQuery, readHomeJson } from "../coin-home/home-client.ts";
import { tabActivityHints } from "../home/activity-hints.ts";
import type { FreshnessHint } from "../home/feed-freshness.ts";
import { useSocialViewer } from "../SignInGate";
import { useWatchlistSnapshot } from "../watchlist/Watchlist.tsx";
import { statKey, type Board } from "./app-home-live.ts";
import { boardTrades, earlyFill, followedTrades, keepParts, landTrade, LIVE_SHOWN, liveTradeId, mergeTrades, readTrades, tickerFill, type LiveTrade, type ReadPage } from "./live-trades-model.ts";
import type { HomeTickerTrade } from "./use-home-board.ts";

/** The first page of the day's trades: more than the panel lists, since a transaction can fill several rows. */
const LIVE_PAGE = `${SOCIAL_HOME_ACTIVITY_STREAM_PATH}?window=24h&limit=50`;
/**
 * After a trade lands, the server's list is read again, no sooner than this after the last time a trade asked for it: it
 * names the trader and carries any coin the board does not show. Every trade on the board is in the panel before that,
 * from the hint alone. A read that failed counts too.
 */
export const NAMES_EVERY_MS = 60_000;
/** Tabs hear of one trade together, so each waits a little longer than the last. */
const SPREAD_MS = 5_000;
/**
 * A panel on screen reads the list again before the names it brought lapse (`whoOf`), so a market where nothing trades
 * keeps them, and an account that went private loses its own.
 */
const RENEW_MS = ANSWER_TTL_MS - SPREAD_MS;
/** The answer is shared at the edge for this long, so nothing is newer before. */
export const SHARED_MS = 10_000;
/** A report of an older trade is a catch-up. The next read has it in its place. */
const FRESH_MS = 60_000;

export const liveTradesQuery = () => queryOptions({
  queryKey: queryKeys.home.liveTrades,
  queryFn: ({ signal }) => readHomeJson<HomeActivityStreamPage>(LIVE_PAGE, "Live trades", homeActivityStreamReadSchema, signal),
  staleTime: NAMES_EVERY_MS,
});

const noToken = async () => null;

/** A list with names on it is read again while it is on screen, and when the tab comes back to it. A failed read waits as every other does. */
const RENEWED = {
  refetchInterval: (query: Parameters<typeof recheckFailed>[0]) => query.state.status === "error" ? recheckFailed(query) : RENEW_MS,
  refetchOnWindowFocus: true,
} as const;

export function rowsOf(board: Board | null): readonly AppHomeCoin[] {
  return board ? APP_HOME_COLUMNS.flatMap((column) => board[column]) : [];
}

/** A trade the tab just heard of, on a coin the board shows. */
export function heardTrade({ trade }: FreshnessHint, rows: readonly AppHomeCoin[]): LiveTrade | null {
  if (!trade?.kind || !trade.timestampMs || Math.abs(Date.now() - trade.timestampMs) > FRESH_MS) return null;
  const type = trade.coinType && statKey(trade.coinType);
  const coin = rows.find((row) => (trade.presaleId && row.presale_id === trade.presaleId) || (type && statKey(row.coin_type) === type));
  if (!coin) return null;
  const side = trade.kind === "trade_buy" ? "buy" : "sell";
  const { type: quote_type, symbol: quote_symbol, decimals: quote_decimals } = coin.quote;
  const atoms = trade.quoteType === quote_type && trade.quoteAtoms;
  return {
    id: liveTradeId(trade.cursor, coin.coin_type, side), side, atMs: trade.timestampMs, coin,
    fills: new Map([[trade.provisional ? earlyFill(trade.cursor) : trade.cursor, { usd: trade.usd === undefined ? null : Number(trade.usd), quote: atoms ? { quote_type, quote_symbol, quote_decimals, atoms } : null }]]),
    wallet: trade.actor, position: trade.provisional ? undefined : trade.cursor, capUsd: null,
  };
}

/** The ticker writes its amounts as numbers. */
const TICKER_DECIMALS = 9;

/** The ticker's trade, for the coins whose trades reach Home only through their price stream. */
function tickerLive({ id, coin, side, atMs, actor, position, usd, amount, pay }: HomeTickerTrade): LiveTrade {
  return {
    id: liveTradeId(position ?? id, coin.coin_type, side), side, atMs, coin,
    fills: new Map([[tickerFill(id), {
      usd: usd == null ? null : Number(usd),
      quote: { quote_type: pay, quote_symbol: pay, quote_decimals: TICKER_DECIMALS, atoms: BigInt(Math.round(amount * 10 ** TICKER_DECIMALS)).toString() },
    }]]),
    wallet: actor ?? undefined, position, capUsd: null,
  };
}

/** The trades that landed since the panel opened, newest first. */
function useLandedTrades(rows: readonly AppHomeCoin[], latest: HomeTickerTrade | null, on: boolean, onLanded: () => void) {
  const [landed, setLanded] = useState<readonly LiveTrade[]>([]);
  const [noted, setNoted] = useState(latest);
  if (noted !== latest) {
    setNoted(latest);
    if (latest && on) setLanded((now) => landTrade(now, tickerLive(latest)));
  }
  const hear = useEffectEvent((hint: FreshnessHint) => {
    const trade = heardTrade(hint, rows);
    if (trade) setLanded((now) => landTrade(now, trade));
    // A trade on a coin the board does not show is in the server's list alone.
    if (hint.trade?.kind || hint.commitment || hint.reconnect) onLanded();
  });
  useEffect(() => on ? tabActivityHints()?.subscribeHints((hint) => hear(hint)) : undefined, [on]);
  return landed;
}

/** The day's newest trades, as one page of the server's. */
export const everyonesPage = (page: HomeActivityStreamPage | undefined, readAtMs: number): ReadPage => ({ events: page?.events ?? [], readAtMs, more: page?.next_cursor != null });

type Answer<T> = Readonly<{ data: T | undefined; dataUpdatedAt: number }>;
const NO_ANSWER = { data: undefined, dataUpdatedAt: 0 };

/** The server's trades. An answer that stops in the middle of a transaction keeps the parts the last one had. */
function useReadTrades(everyone: Answer<HomeActivityStreamPage>, followed: Answer<Readonly<{ events: ReadPage["events"] }>>): readonly LiveTrade[] {
  const answer = useMemo(() => readTrades(
    everyonesPage(everyone.data, everyone.dataUpdatedAt),
    { events: followed.data?.events ?? [], readAtMs: followed.dataUpdatedAt, more: followed.data?.events.length === HOME_TAPE_LIMIT, followed: true },
  ), [everyone.data, everyone.dataUpdatedAt, followed.data, followed.dataUpdatedAt]);
  const [known, setKnown] = useState({ answer, trades: answer });
  if (known.answer === answer) return known.trades;
  const trades = keepParts(known.trades, answer);
  setKnown({ answer, trades });
  return trades;
}

type LiveRead = Readonly<{ state: Pick<QueryState, "status" | "error" | "dataUpdatedAt" | "errorUpdatedAt" | "errorUpdateCount"> }>;

/** How long until a trade may have the server's list read again: a while after the last one that did (`askedAtMs`) or a failure, and never inside the wait a refusal asked for. */
export function readAgainInMs(query: LiveRead | undefined, askedAtMs: number, nowMs: number): number {
  if (!query) return 0;
  const { dataUpdatedAt, errorUpdatedAt } = query.state;
  const refused = recheckFailed(query) || 0;
  return Math.max(0, Math.max(askedAtMs, errorUpdatedAt) + NAMES_EVERY_MS - nowMs, dataUpdatedAt + SHARED_MS - nowMs, errorUpdatedAt + refused - nowMs);
}

/** Asks for the server's list again, once however many trades landed meanwhile, and not at all once the panel is gone. */
function useReadAgain(on: boolean): () => void {
  const client = useAppQueryClient();
  const timer = useRef<number | undefined>(undefined);
  const askedAt = useRef(0);
  useEffect(() => {
    if (on) return () => { window.clearTimeout(timer.current); timer.current = undefined; };
  }, [on]);
  return () => {
    if (timer.current !== undefined) return;
    const { queryKey } = liveTradesQuery();
    const landedAt = Date.now();
    const known = () => client.getQueryCache().find({ queryKey, exact: true });
    const waitMs = () => readAgainInMs(known(), askedAt.current, Date.now());
    const read = () => {
      timer.current = undefined;
      // Another read answered while this one waited, so it has the trade.
      const answeredAt = known()?.state.dataUpdatedAt ?? 0;
      if (answeredAt >= landedAt) { askedAt.current = answeredAt; return; }
      // Or it was refused.
      const left = waitMs();
      if (left > 0) { timer.current = window.setTimeout(read, left); return; }
      askedAt.current = Date.now();
      void client.refetchQueries({ queryKey, exact: true, type: "active" }, { cancelRefetch: false });
    };
    timer.current = window.setTimeout(read, waitMs() + Math.random() * SPREAD_MS);
  };
}

/**
 * Home's Live panel: the day's newest trades, each one that lands, and the last trade of every quiet coin on the
 * board. `following` keeps the ones by people the viewer follows, and on coins the viewer follows.
 */
export function useLiveTrades({ board, latest, on, following }: Readonly<{
  board: Board | null;
  latest: HomeTickerTrade | null;
  /** The panel is on screen. */
  on: boolean;
  following: boolean;
}>) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const names = useTapeNames();
  const read = useQuery({ ...liveTradesQuery(), enabled: on, ...RENEWED }, client);
  const mine = following && viewer.signedIn && viewer.getAccessToken !== undefined;
  const tape = useQuery({ ...followingTapeQuery(viewer.getAccessToken ?? noToken, viewer.callsign ?? "", "24h"), enabled: on && mine, ...RENEWED }, client);
  const { ids } = useWatchlistSnapshot(mine);

  const rows = useMemo(() => rowsOf(board), [board]);
  const landed = useLandedTrades(rows, latest, on, useReadAgain(on));
  const answered = useReadTrades(read, mine ? tape : NO_ANSWER);
  const trades = useMemo(() => {
    const all = mergeTrades(answered, landed, boardTrades(rows));
    return (mine ? followedTrades(all, { people: names.people, coins: ids }) : all).slice(0, LIVE_SHOWN);
  }, [rows, answered, landed, mine, names.people, ids]);

  const settled = !read.isPending && (!mine || !tape.isPending);
  return {
    /** Null until the first answer, so nothing real is ever pushed down by what was there first. */
    trades: settled || landed.length ? trades : null,
    names,
    onRetry: (read.isError || (mine && tape.isError)) && !trades.length
      ? () => void Promise.all([read.isError && read.refetch(), mine && tape.isError && tape.refetch()]) : undefined,
  };
}
