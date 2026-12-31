"use client";

import { LaunchFilterControls } from "#web/components/blast-ui/blocks/home/LaunchFilterControls.tsx";
import type { TrendingBarProps } from "#web/components/blast-ui/blocks/home/TrendingBar.tsx";
import { trendingListOf } from "#web/components/blast-ui/blocks/home/trending-orders.ts";

import { useOpenSignIn } from "../SignInGate";
import { FOLLOWING_UNAVAILABLE, followingWindow } from "./app-home-model";
import { useSignedOut } from "./use-following-rows";
import type { HomeController } from "./use-home-controller";

/**
 * Trending's bar over Home's saved choices. Your own coins have figures over 1h and 24h only, so with Positions or
 * Following on it shows the one that covers the pick; the pick stays saved for when both are off.
 * `worth`: what your coins are worth, on the phone's Positions. `restart`: a changed list starts from its first rows.
 */
export function useTrendingFilters(home: HomeController, { worth, restart }: Readonly<{ worth?: string | null; restart?: () => void }> = {}) {
  const signIn = useOpenSignIn();
  const signedOut = useSignedOut();
  const own = { positions: home.positions && !signedOut, following: home.following && !signedOut };
  const personal = own.positions || own.following;
  const then = <T,>(change: (next: T) => void) => (next: T) => {
    change(next);
    restart?.();
  };
  const setOwn = then(home.setPersonal);
  const bar: Omit<TrendingBarProps, "frame"> = {
    list: trendingListOf(home.sort), onList: then(home.setSort),
    timeframe: personal ? followingWindow(home.trendingWindow) : home.trendingWindow, onTimeframe: then(home.setTrendingWindow),
    unavailable: personal ? FOLLOWING_UNAVAILABLE : undefined,
    filters: <LaunchFilterControls label="Filter Trending" held={own.positions} followed={own.following} worth={signedOut ? undefined : worth}
      onHeld={signedOut ? signIn : () => setOwn({ positions: !own.positions })}
      onFollowed={signedOut ? signIn : () => setOwn({ following: !own.following })} />,
  };
  return { signIn, own, personal, shown: bar.timeframe, bar, onAll: () => setOwn({ positions: false, following: false }) };
}
