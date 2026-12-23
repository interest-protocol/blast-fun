"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { useOpeningCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { priceWarning } from "#web/components/blast-ui/service-status.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { coinFrame, noFrame, onCoinFrame } from "./coin-frame-code.ts";
import { readPressedCoin } from "./pressed-coin-read.ts";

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
  return draw ? <>{draw({ coin, late })}</> : null;
}
