import { createElement, type ReactNode } from "react";

import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";

type DrawFrame = (coin: OpeningCoin, late: boolean) => ReactNode;

// Not a Suspense boundary: React holds a boundary's late content back for up to 300 ms, and this is only worth drawing now.
let loaded: DrawFrame | undefined;
let show: (() => void) | undefined;

export const coinFrame = () => loaded;
export const noFrame = () => undefined;

export function onCoinFrame(onLoad: () => void) {
  show = onLoad;
  return () => { show = undefined; };
}

/** The code a coin page needs whichever coin it is: the frame of a pressed row and the chart's renderer. */
export function warmCoinPage() {
  warmCoinChart();
  if (loaded) return;
  void import("./CoinOpening.tsx").then(({ CoinOpening }) => {
    loaded = (coin, late) => createElement(CoinOpening, { coin, late });
    show?.();
  }, noFrame);
}
