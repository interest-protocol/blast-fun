"use client";
import { useCallback, useContext, useMemo, useState } from "react";
import type { HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import { FIRST_BOARD, placeFigure, saleStory, traders, type BoardQuery } from "#web/components/blast-ui/blocks/leaderboard/feed.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { capOf, useCoinMarkets } from "#web/components/social/coin-home/use-coin-markets.ts";
import { SocialAccountContext } from "#web/components/social/use-social-account";
import { SignInLink, useSocialViewer } from "#web/components/social/SignInGate";
import type { BoardViewer } from "#web/components/blast-ui/blocks/leaderboard/OwnPlace";
import { useAccountSwitchPending } from "#web/components/social/use-header-account-state";
import { Leaderboard, type LiveCoins } from "#web/components/blast-ui/blocks/leaderboard/Leaderboard";
import { SaleStoryContext, TradeOwnerContext } from "#web/components/blast-ui/blocks/leaderboard/card-session";

function useShareAccount() {
  const session = useContext(SocialAccountContext);
  const viewer = useSocialViewer();
  const switching = useAccountSwitchPending();
  if (
    switching ||
    !viewer.signedIn ||
    viewer.signingOut ||
    viewer.sessionPending ||
    !viewer.sessionIdentity ||
    viewer.sessionIdentity !== session?.sessionIdentity ||
    session.sessionStatus !== "authenticated" ||
    session.status !== "ready" ||
    !session.account ||
    session.account.callsign !== viewer.callsign
  )
    return null;
  return session.account;
}

/** Who the board marks as "You". Nobody while the session is still being read. */
function useBoardViewer(callsign: string | null | undefined): BoardViewer | undefined {
  const { signedIn, sessionPending, signingOut } = useSocialViewer();
  const switching = useAccountSwitchPending();
  return useMemo(() => {
    if (callsign) return { callsign };
    return signedIn || sessionPending || signingOut || switching ? undefined : { signIn: <SignInLink /> };
  }, [callsign, signedIn, sessionPending, signingOut, switching]);
}

const boardKey = ({ search, page }: BoardQuery) => queryKeys.leaderboard(search, page);

/**
 * The board's reads, kept for the tab: a return draws the last ranking while it is read again, and the page that takes
 * over from this screen as its own loading state joins the read already on its way.
 */
function useBoardReads() {
  const client = useAppQueryClient();
  const load = useCallback((query: BoardQuery) => client.fetchQuery({
    queryKey: boardKey(query),
    queryFn: ({ signal }) => traders(query, signal),
    staleTime: PUBLIC_STALE_MS,
    retry: false,
  }), [client]);
  const figure = useCallback((place: number) => client.fetchQuery({
    queryKey: queryKeys.leaderboardFigure(place),
    queryFn: ({ signal }) => placeFigure(place, signal),
    staleTime: PUBLIC_STALE_MS,
    retry: false,
  }), [client]);
  const [last] = useState(() => client.getQueryData<HomeTradersPage>(boardKey(FIRST_BOARD)));
  return { load, figure, last };
}

/** The coins the opened account holds, at their prices as they move. */
function useLiveCoins(): LiveCoins {
  const [coins, watch] = useState<Parameters<LiveCoins["watch"]>[0]>([]);
  const { market, pending } = useCoinMarkets(coins, coins.length > 0);
  return {
    watch,
    pending,
    now: (coinType) => {
      const coin = market(coinType);
      return coin && { price: coin.price_usd, cap: capOf(coin) };
    },
  };
}

export default function LeaderboardScreen() {
  const account = useShareAccount();
  const viewer = useBoardViewer(account?.callsign);
  const board = useBoardReads();
  const live = useLiveCoins();
  return (
    <TradeOwnerContext.Provider value={account}>
      <SaleStoryContext.Provider value={saleStory}><Leaderboard {...board} live={live} viewer={viewer} /></SaleStoryContext.Provider>
    </TradeOwnerContext.Provider>
  );
}
