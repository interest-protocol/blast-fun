"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";

import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { useOpeningCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { priceWarning } from "#web/components/blast-ui/service-status.ts";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";

type DrawFrame = (coin: OpeningCoin, late: boolean) => ReactNode;

// Not a Suspense boundary: React holds a boundary's late content back for up to 300 ms, and this is only worth drawing now.
let loaded: DrawFrame | undefined;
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
  if (loaded) return;
  void import("./CoinOpening.tsx").then(({ CoinOpening }) => {
    loaded = (coin, late) => <CoinOpening coin={coin} late={late} />;
    show?.();
  }, none);
}

/** The pressed coin's frame, once its code is here. Until then the page stays as it is, with the progress line. */
export function OpeningCoinPage() {
  const coin = useOpeningCoin();
  return coin && <PressedCoin coin={coin} key={coin.address ?? coin.symbol} />;
}

/** Mounts with the press, before the frame's code: a list whose prices were late then stays marked, whatever it does meanwhile. */
export function PressedCoin({ coin }: Readonly<{ coin: OpeningCoin }>) {
  const { prices } = useHeaderExtras();
  const [late] = useState(() => priceWarning(prices) !== null);
  const draw = useSyncExternalStore(subscribe, frame, none);
  return draw ? draw(coin, late) : null;
}
