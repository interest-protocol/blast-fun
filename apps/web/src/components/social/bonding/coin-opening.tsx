"use client";

import { useSyncExternalStore } from "react";

import { useOpeningCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";

type Frame = typeof import("./CoinOpening.tsx").CoinOpening;

// Not a Suspense boundary: React holds a boundary's late content back for up to 300 ms, and this is only worth drawing now.
let loaded: Frame | undefined;
let show: (() => void) | undefined;
const frame = () => loaded;
const none = () => undefined;
function subscribe(onLoad: () => void) {
  show = onLoad;
  return () => { show = undefined; };
}

/** The code a coin page needs whichever coin it is: the frame of a pressed row and the chart's renderer. */
export function warmCoinPage() {
  warmCoinChart();
  if (!loaded) void import("./CoinOpening.tsx").then((module) => { loaded = module.CoinOpening; show?.(); }, none);
}

/** The pressed coin's frame, once its code is here. Until then the page stays as it is, with the progress line. */
export function OpeningCoinPage() {
  const coin = useOpeningCoin();
  const Frame = useSyncExternalStore(subscribe, frame, none);
  return coin && Frame ? <Frame coin={coin} /> : null;
}
