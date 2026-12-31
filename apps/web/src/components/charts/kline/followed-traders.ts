"use client";

import { useIsFetching, type Query } from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { TRADER_PROFILES_LIMIT, type TraderProfile, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { askTraderNames, TRADER_PROFILES_QUERY } from "#web/components/launchpad/activity/trader-profiles.ts";
import { useFollowingWallets } from "#web/components/social/buy-alerts/use-following-wallets.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useViewerStateStore } from "#web/components/social/ViewerState.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CandlesOnly } from "./chart-coin.ts";
import { profileAt, rememberProfiles, type PersonTrade, type SeenProfile } from "./people-bubbles.ts";

/** The people the viewer follows: their wallets in lower case and, for trades that come with a name in place of a wallet, their public names. */
export type Followed = ReadonlySet<string>;
export const NOBODY: Followed = new Set();
const NO_PROFILES: ReadonlyMap<string, SeenProfile> = new Map();

/** Only the followed wallets that traded last are asked about, two trades each: one read when a chart opens, however many the viewer follows. */
const ASKED_WALLETS = TRADER_PROFILES_LIMIT / 2;

const NOTHING = () => () => {};

/** The followed wallets, from the read the tape's names already make: each one's face and name come from its trade's own lookup (`followedTrader`). Empty for a visitor, and while `enabled` is false: a chart with no Following switch asks for nobody. Empty too in a pressed coin's frame, which reads nothing. */
export function useFollowedTraders(enabled = true): Followed {
  const { signedIn, getAccessToken } = useSocialViewer();
  const accountId = useContext(SocialAccountContext)?.account?.account_id;
  const candlesOnly = useContext(CandlesOnly);
  const { wallets } = useFollowingWallets(enabled && !candlesOnly && signedIn && accountId && getAccessToken ? { accountId, getAccessToken } : null);
  return useMemo(() => wallets?.length ? new Set(wallets.map(wallet => wallet.toLowerCase())) : NOBODY, [wallets]);
}

/**
 * `followed` with the public names among `trades` the viewer follows. A presale's trades name their trader and leave the
 * wallet out, so those are looked up in the follows its trade list reads. Nothing is asked while the layer is off.
 */
export function useFollowedNames(followed: Followed, trades: readonly PersonTrade[], enabled: boolean): Followed {
  const store = useViewerStateStore();
  const names = useMemo(() => enabled ? [...new Set(trades.flatMap(trade => trade.address === null ? trade.profile.callsign : []))] : [], [trades, enabled]);
  useEffect(() => {
    if (names.length) store?.want({ callsigns: names });
  }, [store, names]);
  const read = () => names.filter(callsign => store?.following({ kind: "account", callsign })).join(" ");
  const known = useSyncExternalStore(store?.subscribe ?? NOTHING, read, () => "");
  return useMemo(() => known ? new Set([...followed, ...known.split(" ")]) : followed, [followed, known]);
}

/**
 * The followed person behind a trade, once the naming rule names them for the trade's own time: following someone never
 * ties them to a trade their wallet made before it was linked.
 */
export function followedTrader(trade: PersonTrade, followed: Followed, seen: ReadonlyMap<string, SeenProfile>): TraderProfile | null {
  if (trade.anonymous) return null;
  if (trade.address === null) return followed.has(trade.profile.callsign) ? trade.profile : null;
  return followed.has(trade.address.toLowerCase()) ? profileAt(seen, trade.address, trade.timestampMs) : null;
}

/**
 * The trades to ask about: each followed wallet's oldest, which names all its later ones, and its newest. A wallet linked
 * between the two is named from its newest on, never earlier than an answer says. The places are counted before the answers,
 * so an answer never starts another read.
 */
export function followedAsks(trades: readonly DatedTrade[], followed: Followed, seen: ReadonlyMap<string, SeenProfile>): TraderProfileRequest[] {
  const spans = new Map<string, { oldest: number; newest: number }>();
  for (const { address, anonymous, timestampMs } of trades) {
    if (address === null || anonymous || !followed.has(address.toLowerCase())) continue;
    const span = spans.get(address);
    spans.set(address, { oldest: Math.min(span?.oldest ?? timestampMs, timestampMs), newest: Math.max(span?.newest ?? timestampMs, timestampMs) });
  }
  return [...spans].sort(([, a], [, b]) => b.newest - a.newest).slice(0, ASKED_WALLETS)
    .flatMap(([address, { oldest, newest }]) => [...new Set([oldest, newest])]
      .filter(timestampMs => !profileAt(seen, address, timestampMs))
      .map(timestampMs => ({ address, timestampMs })));
}

/** Asks who made them. The answers land beside the trade list's and the faces', so `seen` picks them up. */
export function useAskFollowed(asks: readonly TraderProfileRequest[]) {
  const client = useAppQueryClient();
  // A followed wallet has a name now, so one it lacked at an older trade is no reason to leave out its newer one.
  useEffect(() => { if (asks.length) askTraderNames(client, asks, true); }, [client, asks]);
}

/**
 * Every trader profile the trade list's lookup has answered this visit, per wallet. The list asks about its newest
 * trades and those scrolled into view, so profiles build up, and a wallet has one name on the chart and in the list.
 */
export function useSeenTraderProfiles(enabled: boolean): ReadonlyMap<string, SeenProfile> {
  const client = useAppQueryClient();
  const [seen, setSeen] = useState(NO_PROFILES);
  useEffect(() => {
    if (!enabled) return;
    const cache = client.getQueryCache();
    const read = (queries: readonly Query[]) => setSeen((held) => rememberProfiles(held, queries.map(({ state }) => state).sort((a, b) => a.dataUpdatedAt - b.dataUpdatedAt).map(({ data }) => data)));
    read(cache.findAll({ queryKey: [TRADER_PROFILES_QUERY] }));
    return cache.subscribe((event) => {
      if (event.type === "updated" && event.query.queryKey[0] === TRADER_PROFILES_QUERY) read([event.query]);
    });
  }, [client, enabled]);
  return seen;
}

/** A trade as the naming rule needs it: whose, and when. */
export type DatedTrade = Readonly<{ address: string | null; timestampMs: number; anonymous?: true }>;

/**
 * Tells which trades of a public list are by somebody the viewer follows, by the naming rule and never by the wallet
 * alone (`followedTrader`), and asks for the names still missing. `asking`: they are on their way.
 */
export function useFollowedAt(trades: readonly DatedTrade[], followed: Followed, enabled: boolean) {
  const client = useAppQueryClient(), seen = useSeenTraderProfiles(enabled);
  const asks = useMemo(() => enabled ? followedAsks(trades, followed, seen) : [], [enabled, trades, followed, seen]);
  useAskFollowed(asks);
  const reading = useIsFetching({ queryKey: [TRADER_PROFILES_QUERY, "trade"] }, client) > 0;
  const isFollowed = useCallback((address: string, timestampMs: number) =>
    followed.has(address.toLowerCase()) && profileAt(seen, address, timestampMs) !== null, [followed, seen]);
  return { isFollowed, asking: asks.length > 0 && reading };
}
