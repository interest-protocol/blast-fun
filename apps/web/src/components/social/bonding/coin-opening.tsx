"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { useOpeningCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { priceWarning } from "#web/components/blast-ui/service-status.ts";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { coinsByIdsQuery } from "#web/components/social/coin-home/home-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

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
  // The page's own read of the coin (`useHomeCoin`), begun with the press: its figures are here, or on their way, when the page asks.
  const client = useAppQueryClient();
  const coinType = coinKey(coin.address);
  useEffect(() => {
    if (coinType) void client.prefetchQuery(coinsByIdsQuery([coinType], "24h", undefined, "row"));
  }, [client, coinType]);
  return draw ? draw(coin, late) : null;
}
