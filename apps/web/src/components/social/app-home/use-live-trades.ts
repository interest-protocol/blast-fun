"use client";

import { queryOptions, useQuery, type Query, type QueryState } from "@tanstack/react-query";
import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { APP_HOME_COLUMNS, type AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_TAPE_LIMIT, SOCIAL_HOME_ACTIVITY_STREAM_PATH, type HomeActivityStreamPage } from "@blast/core/modules/social/contracts/home.ts";
import { homeActivityStreamReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import { PublicError } from "#web/lib/errors.ts";
import { recheckFailed } from "#web/lib/query/client.ts";
import { hasFailed } from "#web/lib/query/failed-read.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { ANSWER_TTL_MS, learnListed, useTapeNames } from "../buy-alerts/tape-names.ts";
import { useFollowingWallets } from "../buy-alerts/use-following-wallets.ts";
import { followingTapeQuery, readHomeSaid } from "../coin-home/home-client.ts";
import { tabActivityHints } from "../home/activity-hints.ts";
import type { FreshnessHint } from "../home/feed-freshness.ts";
import { useSocialViewer } from "../SignInGate";
import { SocialAccountContext } from "../use-social-account";
import { useWatchlistSnapshot } from "../watchlist/Watchlist.tsx";
import { statKey, type Board } from "./app-home-live.ts";
import { boardTrades, earlyFill, followedTrades, keepParts, landTrade, LIVE_SHOWN, liveTradeId, mergeTrades, readTrades, settleTrades, tickerFill, withoutNobody, type LiveTrade, type ReadPage } from "./live-trades-model.ts";
import type { HomeTickerTrade } from "./use-home-board.ts";

/** The first page of the day's trades: more than the panel lists, since a transaction can fill several rows. */
const LIVE_PAGE = `${SOCIAL_HOME_ACTIVITY_STREAM_PATH}?window=24h&limit=50`;

/** With each trade's market cap. A server from before `market_caps` refuses the whole request, so it is asked again without. */
async function readLivePage(signal: AbortSignal): Promise<LivePage> {
  const read = (path: string) => readHomeSaid<HomeActivityStreamPage>(path, "Live trades", homeActivityStreamReadSchema, signal);
  try {
    return await read(`${LIVE_PAGE}&market_caps=1`);
  } catch (error) {
    if (error instanceof PublicError && error.httpStatus === 400) return read(LIVE_PAGE);
    throw error;
  }
}

/**
 * After a trade lands, the server's list is read again, no sooner than this after the last time a trade asked for it: it
 * names the trader and carries any coin the board does not show. Every trade on the board is in the panel before that,
 * from the hint alone. A read that failed counts too.
 */
export const NAMES_EVERY_MS = 60_000;
/** Tabs hear of one trade together, so each waits a little longer than the last. */
const SPREAD_MS = 5_000;
/** A list on screen is never read again sooner than this for its names: when the answer was already old, they go for a moment instead. */
const RENEW_AT_LEAST_MS = 40_000;
/** The answer is shared at the edge for this long, so nothing is newer before. */
export const SHARED_MS = 10_000;
/** A report of an older trade is a catch-up. The next read has it in its place. */
const FRESH_MS = 60_000;

type LivePage = HomeActivityStreamPage & Readonly<{ saidAtMs: number }>;

export const liveTradesQuery = () => queryOptions({
  queryKey: queryKeys.home.liveTrades,
  queryFn: async ({ signal }): Promise<LivePage> => {
    const page = await readLivePage(signal);
    // Every place that shows a trade goes by the tape's names, so it hears first of an account that went private.
    learnListed(page.events.map(({ activity_id, actor }) => ({ id: activity_id, named: actor.type === "account" })), page.saidAtMs, Date.now());
    return page;
  },
  staleTime: NAMES_EVERY_MS,
});

const noToken = async () => null;

/**
 * How long after an answer or a failure a list on screen is read again: before the names it brought lapse (`whoOf`), so a
 * market where nothing trades keeps them, and an account that went private loses its own. A list that names nobody has
 * nothing to keep. Tabs that heard of one trade together ask apart. A failure waits as every other does, and never less.
 */
export function renewInMs({ state }: Pick<Query<LivePage>, "state">): number | false {
  const { data, dataUpdatedAt, status } = state;
  if (status === "error") {
    const recheck = recheckFailed({ state });
    return recheck && data ? Math.max(recheck, RENEW_AT_LEAST_MS) : recheck;
  }
  if (!data?.events.some(({ actor }) => actor.type === "account")) return false;
  const early = SPREAD_MS * (0.5 + (dataUpdatedAt % 1_000) / 1_000);
  return Math.max(RENEW_AT_LEAST_MS, Math.round(data.saidAtMs + ANSWER_TTL_MS - early - dataUpdatedAt));
}

/** A tab brought back to the front asks at once when its turn passed while it was away, and after a failure not before it. */
export function renewOnReturn(query: Pick<Query<LivePage>, "state">, nowMs: number): boolean | "always" {
  const wait = renewInMs(query);
  const { status, dataUpdatedAt, errorUpdatedAt } = query.state;
  const due = wait !== false && nowMs >= (status === "error" ? errorUpdatedAt : dataUpdatedAt) + wait;
  return due ? "always" : status !== "error";
}

const RENEWED = {
  refetchInterval: renewInMs,
  refetchOnWindowFocus: (query: Pick<Query<LivePage>, "state">) => renewOnReturn(query, Date.now()),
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

/** The trades that landed since the panel opened, newest first, each as the server's last `answer` with it had it. */
function useLandedTrades(rows: readonly AppHomeCoin[], latest: HomeTickerTrade | null, answer: readonly LiveTrade[], on: boolean, onLanded: () => void) {
  const [landed, setLanded] = useState<readonly LiveTrade[]>([]);
  const [settled, setSettled] = useState(answer);
  if (settled !== answer) {
    setSettled(answer);
    // Also by the one before, for a report that came after it.
    setLanded((now) => [settled, answer].reduce(settleTrades, now));
  }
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
export const everyonesPage = (page: LivePage | undefined): ReadPage => ({ events: page?.events ?? [], saidAtMs: page?.saidAtMs ?? 0, more: page?.next_cursor != null });

type FollowedPage = Pick<ReadPage, "events" | "saidAtMs">;

/** The server's trades. An answer that stops in the middle of a transaction keeps the parts the last one had. */
function useReadTrades(everyone: LivePage | undefined, followed: FollowedPage | undefined): readonly LiveTrade[] {
  const answer = useMemo(() => readTrades(
    everyonesPage(everyone),
    { events: followed?.events ?? [], saidAtMs: followed?.saidAtMs ?? 0, more: followed?.events.length === HOME_TAPE_LIMIT, followed: true },
  ), [everyone, followed]);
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
      // Nobody is looking: it waits for the tab to come back.
      if (document.visibilityState === "hidden") { arm(SPREAD_MS); return; }
      // Another read answered while this one waited, so it has the trade.
      const answeredAt = known()?.state.dataUpdatedAt ?? 0;
      if (answeredAt >= landedAt) { askedAt.current = answeredAt; return; }
      // Or it was refused.
      const left = waitMs();
      if (left > 0) { arm(left); return; }
      askedAt.current = Date.now();
      void client.refetchQueries({ queryKey, exact: true, type: "active" }, { cancelRefetch: false });
    };
    const arm = (ms: number) => { timer.current = window.setTimeout(read, ms); };
    arm(waitMs() + Math.random() * SPREAD_MS);
  };
}

/** What the viewer follows while they look at Following: trades of theirs, the people and the coins. `mine`: whose it is, is known. */
function useFollowed(on: boolean, following: boolean) {
  const viewer = useSocialViewer();
  const social = useContext(SocialAccountContext);
  // By the account and not by its callsign, which can be missing or change.
  const accountId = viewer.signedIn ? social?.account?.account_id : undefined;
  const { getAccessToken } = viewer;
  const account = following && accountId && getAccessToken ? { accountId, getAccessToken } : null;
  const mine = account !== null;
  // Read once, and again as the tab comes back. Until then everyone's list, which all tabs share, says which names still stand.
  const tape = useQuery({ ...followingTapeQuery(getAccessToken ?? noToken, accountId ?? "", "24h"), enabled: on && mine, refetchOnWindowFocus: true }, useAppQueryClient());
  const { people, waits: peopleWait } = useFollowingWallets(account);
  const { ids: coins, status } = useWatchlistSnapshot(mine);
  const callsigns = useMemo(() => new Set(people?.map(({ actor }) => actor.callsign)), [people]);
  // Following waits for the account it belongs to.
  const waits = mine ? tape.isPending : social?.status === "loading";
  return { mine, tape, people: callsigns, coins, waits, listed: !waits && !peopleWait && status !== "loading" };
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
  const names = useTapeNames();
  const read = useQuery({ ...liveTradesQuery(), enabled: on, ...RENEWED }, client);
  const { mine, tape, people, coins, waits, listed } = useFollowed(on, following);

  const rows = useMemo(() => rowsOf(board), [board]);
  const answered = useReadTrades(read.data, mine ? tape.data : undefined);
  const landed = useLandedTrades(rows, latest, answered, on, useReadAgain(on));
  const known = useMemo(() => withoutNobody(mergeTrades(answered, landed, boardTrades(rows)), names), [rows, answered, landed, names]);
  const trades = useMemo(() => (following ? mine ? followedTrades(known, { people, coins }) : [] : known).slice(0, LIVE_SHOWN), [known, following, mine, people, coins]);

  const settled = !read.isPending && !(following && waits);
  return {
    /** Null until the first answer, so nothing real is ever pushed down by what was there first. */
    trades: settled || (landed.length && (!following || mine)) ? trades : null,
    /** Every trade the page knows, also the ones past the end of the panel or outside Following. */
    known,
    names,
    /** The server has said what it knows, so the list is whole. */
    answered: read.isSuccess && !(following && waits),
    /** Whom and what the viewer follows is in, or could not be read: no more of it is on its way. */
    listed,
    failed: hasFailed(read),
    onRetry: (read.isError || (mine && tape.isError)) && !trades.length
      ? () => void Promise.all([read.isError && read.refetch(), mine && tape.isError && tape.refetch()]) : undefined,
  };
}
