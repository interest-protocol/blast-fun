"use client";

import { useOpenSignIn } from "../SignInGate";
import { followingWindow } from "./app-home-model";
import { useSignedOut } from "./use-following-rows";
import type { HomeController } from "./use-home-controller";

/** Personal lists share the same 1h/24h reads. Keep the full Trending timeframe for when both chips are off. */
export function useTrendingFilters(home: HomeController, restart?: () => void) {
  const signIn = useOpenSignIn();
  const signedOut = useSignedOut();
  const following = home.following && !signedOut;
  const myCoins = home.myCoins && !signedOut;
  const personal = following || myCoins;
  const shown = personal ? followingWindow(home.trendingWindow) : home.trendingWindow;
  const setFollowing = (on: boolean) => {
    home.setFollowing(on);
    restart?.();
  };
  const onMyCoins = () => {
    home.setMyCoins(!myCoins);
    restart?.();
  };
  return {
    signIn, personal, shown,
    chips: {
      following, myCoins, signedOut,
      onMyCoins: signedOut ? signIn : onMyCoins,
      onFollowing: signedOut ? signIn : () => setFollowing(!following),
      onAll: () => setFollowing(false),
    },
  };
}
