"use client";

import { useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { TRADER_PROFILES_LIMIT, type TraderProfile, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { askTraderNames } from "#web/components/launchpad/activity/trader-profiles.ts";
import { useFollowingWallets } from "#web/components/social/buy-alerts/use-following-wallets.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useViewerStateStore } from "#web/components/social/ViewerState.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { CandlesOnly } from "./chart-coin.ts";
import { tradeNameKey, type dueAgain, type PersonTrade, type TradeNames } from "./people-bubbles.ts";

/** The people the viewer follows: their wallets in lower case and, for trades that come with a name in place of a wallet, their public names. */
export type Followed = ReadonlySet<string>;
export const NOBODY: Followed = new Set();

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
 * The followed person behind a trade, once the server says that this very trade is theirs. Following someone, or knowing
 * their name at another trade, never ties them to one their wallet made while it was not linked.
 */
export function followedTrader(trade: PersonTrade, followed: Followed, names: TradeNames): TraderProfile | null {
  if (trade.anonymous) return null;
  if (trade.address === null) return followed.has(trade.profile.callsign) ? trade.profile : null;
  return followed.has(trade.address.toLowerCase()) ? names.get(tradeNameKey(trade.address, trade.timestampMs))?.profile ?? null : null;
}

/** The newest trades by followed wallets, one read's worth. */
function newestFollowed(trades: readonly PersonTrade[], followed: Followed): (readonly [key: string, ask: TraderProfileRequest])[] {
  const asks = new Map<string, TraderProfileRequest>();
  for (const { address, anonymous, timestampMs } of trades) {
    if (address !== null && !anonymous && followed.has(address.toLowerCase())) asks.set(tradeNameKey(address, timestampMs), { address, timestampMs });
  }
  return [...asks].sort(([, a], [, b]) => b.timestampMs - a.timestampMs).slice(0, TRADER_PROFILES_LIMIT);
}

/** The trades to ask about. The places are counted before the answers, so an answer never starts another read. */
export function followedAsks(trades: readonly PersonTrade[], followed: Followed, names: TradeNames): TraderProfileRequest[] {
  return newestFollowed(trades, followed).flatMap(([key, ask]) => names.has(key) ? [] : ask);
}

/**
 * What to ask again in time (`dueAgain`) to keep the names on all these trades: one question for each followed wallet, about
 * its earliest trade of those that wait longest. The answer confirms the name at the later ones (`rememberNames`).
 */
export function followedNamed(trades: readonly PersonTrade[], followed: Followed, names: TradeNames): Parameters<typeof dueAgain>[0] {
  const oldest = new Map<string, Parameters<typeof dueAgain>[0][number]>();
  for (const { address, anonymous, timestampMs } of trades) {
    if (address === null || anonymous || !followed.has(address.toLowerCase())) continue;
    const name = names.get(tradeNameKey(address, timestampMs)), known = oldest.get(address);
    if (!name?.profile || (known && (known.readMs < name.readMs || (known.readMs === name.readMs && known.ask.timestampMs <= timestampMs)))) continue;
    oldest.set(address, { ask: { address, timestampMs }, readMs: name.readMs });
  }
  return [...oldest.values()];
}

/** Asks who made them. The answers land beside the trade list's and the faces', where the chart reads them all. */
export function useAskFollowed(asks: readonly TraderProfileRequest[]) {
  const client = useAppQueryClient();
  // A followed wallet has a name now, so one it lacked at an older trade is no reason to leave out its newer one.
  useEffect(() => { if (asks.length) askTraderNames(client, asks, true); }, [client, asks]);
}
