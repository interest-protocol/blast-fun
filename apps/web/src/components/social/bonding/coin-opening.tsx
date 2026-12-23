"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { CoinLoading } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { useOpeningCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { priceWarning } from "#web/components/blast-ui/service-status.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { coinFrame, noFrame, onCoinFrame } from "./coin-frame-code.ts";
import { readPressedCoin } from "./pressed-coin-read.ts";

/** Coins pressed on a list whose prices were late: their figures stay marked until the page has its own. */
const lateCoins = new WeakSet<OpeningCoin>();

/** The pressed coin's frame, once its code is here. Until then the page stays as it is, with the progress line. */
export function OpeningCoinPage() {
  const coin = useOpeningCoin();
  return coin && <PressedCoin coin={coin} key={coin.address ?? coin.symbol} />;
}

/** Mounts with the press, before the frame's code: a list whose prices were late then stays marked, whatever it does meanwhile. */
export function PressedCoin({ coin }: Readonly<{ coin: OpeningCoin }>) {
  const { prices } = useHeaderExtras();
  const [late] = useState(() => priceWarning(prices) !== null);
  const draw = useSyncExternalStore(onCoinFrame, coinFrame, noFrame);
  const client = useAppQueryClient();
  useEffect(() => readPressedCoin(client, coin.address), [client, coin.address]);
  useEffect(() => { if (late) lateCoins.add(coin); }, [coin, late]);
  return draw ? <>{draw({ coin, late, cover: true })}</> : null;
}

/** The same picture in the page's own place, for a page whose loading screen follows the press. */
export function OpenedCoinLoading({ coin }: Readonly<{ coin: OpeningCoin }>) {
  const [late] = useState(() => lateCoins.has(coin));
  const draw = useSyncExternalStore(onCoinFrame, coinFrame, noFrame);
  return draw ? <div inert>{draw({ coin, late })}</div> : <CoinLoading />;
}
