"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { APP_HOME_COLUMNS, type AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { SOCIAL_HOME_ACTIVITY_STREAM_PATH, type HomeActivityStreamPage } from "@blast/core/modules/social/contracts/home.ts";
import { homeActivityStreamReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import { solidNativeAmount } from "#web/components/launchpad/activity/solid-event.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useTapeNames } from "../buy-alerts/tape-names.ts";
import { followingTapeQuery, readHomeJson } from "../coin-home/home-client.ts";
import { tabActivityHints } from "../home/activity-hints.ts";
import type { FreshnessHint } from "../home/feed-freshness.ts";
import { useSocialViewer } from "../SignInGate";
import { useWatchlistSnapshot } from "../watchlist/Watchlist.tsx";
import { statKey, type Board } from "./app-home-live.ts";
import type { LiveFigures } from "./app-home-model.ts";
import { boardTrades, circulating, followedTrades, landTrade, LIVE_SHOWN, liveTradeId, mergeTrades, readTrades, type LiveTrade } from "./live-trades-model.ts";
import type { HomeTickerTrade } from "./use-home-board.ts";

/** The first page of the day's trades: more than the panel lists, since a transaction can fill several rows. */
const LIVE_PAGE = `${SOCIAL_HOME_ACTIVITY_STREAM_PATH}?window=24h&limit=50`;
/**
 * After a trade lands, the server's list is read again no sooner than this: it names the trader and carries any coin the
 * board does not show. A tab where nothing trades reads it once. The answer is shared at the edge for ten seconds.
 */
const NAMES_EVERY_MS = 30_000;
/** Tabs hear of one trade together, so each waits a little longer than the last. */
const SPREAD_MS = 5_000;
/** A report of an older trade is a catch-up. The next read has it in its place. */
const FRESH_MS = 60_000;

export const liveTradesQuery = () => queryOptions({
  queryKey: queryKeys.home.liveTrades,
  queryFn: ({ signal }) => readHomeJson<HomeActivityStreamPage>(LIVE_PAGE, "Live trades", homeActivityStreamReadSchema, signal),
  staleTime: NAMES_EVERY_MS,
});

const noToken = async () => null;

export function rowsOf(board: Board | null): readonly AppHomeCoin[] {
  return board ? APP_HOME_COLUMNS.flatMap((column) => board[column]) : [];
}

/** A trade the tab just heard of, on a coin the board shows. */
function heardTrade({ trade }: FreshnessHint, rows: readonly AppHomeCoin[], figuresOf: (coin: AppHomeCoin) => LiveFigures): LiveTrade | null {
  if (!trade?.kind || !trade.timestampMs || Math.abs(Date.now() - trade.timestampMs) > FRESH_MS) return null;
  const type = trade.coinType && statKey(trade.coinType);
  const coin = rows.find((row) => (trade.presaleId && row.presale_id === trade.presaleId) || (type && statKey(row.coin_type) === type));
  if (!coin) return null;
  const side = trade.kind === "trade_buy" ? "buy" : "sell";
  const cap = figuresOf(coin).marketCapUsd;
  const paid = trade.quoteType === coin.quote.type && trade.quoteAtoms;
  return {
    id: liveTradeId(trade.cursor, coin.coin_type, side), side, atMs: trade.timestampMs, coin,
    usd: trade.usd === undefined ? null : Number(trade.usd),
    native: paid ? solidNativeAmount(paid, coin.quote.decimals, coin.quote.symbol) : null,
    wallet: trade.actor, position: trade.provisional ? undefined : trade.cursor, capUsd: cap === null ? null : Number(cap),
  };
}

/** The ticker's trade, for the coins whose trades reach Home only through their price stream. */
function tickerLive({ id, coin, side, atMs, actor, position, usd, amount, pay }: HomeTickerTrade): LiveTrade {
  return {
    id: liveTradeId(position ?? id, coin.coin_type, side), side, atMs, coin,
    usd: usd == null ? null : Number(usd), native: `${Number(amount.toPrecision(3))}\u00a0${pay}`,
    wallet: actor ?? undefined, position, capUsd: null,
  };
}

/** The trades that landed since the panel opened, newest first. */
function useLandedTrades(rows: readonly AppHomeCoin[], figuresOf: (coin: AppHomeCoin) => LiveFigures, latest: HomeTickerTrade | null, on: boolean, onLanded: () => void) {
  const [landed, setLanded] = useState<readonly LiveTrade[]>([]);
  const [noted, setNoted] = useState(latest);
  if (noted !== latest) {
    setNoted(latest);
    if (latest && on) setLanded((now) => landTrade(now, tickerLive(latest)));
  }
  const hear = useEffectEvent((hint: FreshnessHint) => {
    const trade = heardTrade(hint, rows, figuresOf);
    if (trade) setLanded((now) => landTrade(now, trade));
    // A trade on a coin the board does not show is in the server's list alone.
    if (hint.trade?.kind || hint.commitment || hint.reconnect) onLanded();
  });
  useEffect(() => on ? tabActivityHints()?.subscribeHints((hint) => hear(hint)) : undefined, [on]);
  return landed;
}

/**
 * Home's Live panel: the day's newest trades, each one that lands, and the last trade of every quiet coin on the
 * board. `following` keeps the ones by people the viewer follows, and on coins the viewer follows.
 */
export function useLiveTrades({ board, figuresOf, latest, on, following }: Readonly<{
  board: Board | null;
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
  latest: HomeTickerTrade | null;
  /** The panel is on screen. */
  on: boolean;
  following: boolean;
}>) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const names = useTapeNames();
  const read = useQuery({ ...liveTradesQuery(), enabled: on }, client);
  const mine = following && viewer.signedIn && viewer.getAccessToken !== undefined;
  const tape = useQuery({ ...followingTapeQuery(viewer.getAccessToken ?? noToken, viewer.callsign ?? "", "24h"), enabled: on && mine }, client);
  const { ids } = useWatchlistSnapshot(mine);

  const waiting = useRef<number | null>(null);
  const again = () => {
    if (waiting.current !== null) return;
    const since = Date.now() - read.dataUpdatedAt;
    waiting.current = window.setTimeout(() => {
      waiting.current = null;
      void read.refetch({ cancelRefetch: false });
    }, Math.max(0, NAMES_EVERY_MS - since) + Math.random() * SPREAD_MS);
  };
  useEffect(() => () => { if (waiting.current !== null) window.clearTimeout(waiting.current); }, []);

  const rows = useMemo(() => rowsOf(board), [board]);
  const landed = useLandedTrades(rows, figuresOf, latest, on, again);
  const trades = useMemo(() => {
    const supply = new Map(rows.map((row) => [statKey(row.coin_type), circulating(row)] as const));
    const events = [...read.data?.events ?? [], ...(mine ? tape.data?.events ?? [] : [])];
    const all = mergeTrades(readTrades(events, (type) => supply.get(statKey(type)) ?? null), landed, boardTrades(rows));
    return (mine ? followedTrades(all, { people: names.people, coins: ids }) : all).slice(0, LIVE_SHOWN);
  }, [rows, read.data, tape.data, landed, mine, names.people, ids]);

  const settled = !read.isPending && (!mine || !tape.isPending);
  return {
    /** Null until the first answer, so nothing real is ever pushed down by what was there first. */
    trades: settled || landed.length ? trades : null,
    names,
    onRetry: read.isError && !trades.length ? () => void read.refetch() : undefined,
  };
}
