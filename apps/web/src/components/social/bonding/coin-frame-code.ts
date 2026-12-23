import { createElement, type ComponentProps, type ReactNode } from "react";

import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";

import type { CoinPicture } from "./CoinOpening.tsx";

// Not a Suspense boundary: React holds a boundary's late content back for up to 300 ms, and this is only worth drawing now.
let loaded: ((props: ComponentProps<typeof CoinPicture>) => ReactNode) | undefined;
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
  void import("./CoinOpening.tsx").then(({ CoinOpening, CoinPicture }) => {
    loaded = ({ cover, ...props }) => cover ? createElement(CoinOpening, props) : createElement(CoinPicture, props);
    show?.();
  }, noFrame);
}
