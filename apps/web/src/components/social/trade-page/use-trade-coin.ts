"use client";

import { useQuery } from "@tanstack/react-query";

import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useAsset } from "#web/components/launchpad/trade/orders/order-asset.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { coinPageQuery } from "../coin-home/home-client.ts";
import { homeBuyRoute, tradeCoinOf } from "../coin-home/home-model.ts";
import { emptyCoinView, type WalletCoinView } from "../coins/coin-model.ts";
import { tradableCoinView } from "../coins/swap-model.ts";

/** The page's coin: its name, decimals and mark. `retry` is there once no read could name it. */
export type TradeCoin = Readonly<{ coin: WalletCoinView | null; retry: (() => void) | null }>;

const isCoin = (coinType: string) => (coin: Readonly<{ coin_type: string }>) => coinKey(coin.coin_type) === coinType;

/** `known`: coins a list on the page already named, so a press on a row waits for nothing. */
export function useTradeCoin(coinType: string | null, known: readonly WalletCoinView[]): TradeCoin {
  const client = useAppQueryClient();
  const listed = coinType === null ? undefined : coreCoin(coinType);
  const named = known.find((coin) => coinKey(coin.coinType) === coinType) ?? (listed && emptyCoinView(listed)) ?? null;
  // The coin page's own read, which the market card needs as well.
  const row = useQuery(coinPageQuery({ coinType: named ? null : coinType }), client);
  const home = coinType === null ? undefined : row.data?.coins.find(isCoin(coinType));
  // Neither Home nor the coin list knows it: the chain does.
  const onChain = coinType !== null && !named && !home && !row.isPending;
  const asset = useAsset(coinType ?? "", onChain);

  if (named) return { coin: named, retry: null };
  if (home) return { coin: tradableCoinView(tradeCoinOf(home, homeBuyRoute(home, row.dataUpdatedAt) ?? "swap")), retry: null };
  if (asset.data) {
    const { coinType: type, symbol, decimals, iconUrl } = asset.data;
    return { coin: tradableCoinView({ coin_type: type, symbol, name: symbol, decimals, icon_url: iconUrl, usd_price: null, presale_id: null }), retry: null };
  }
  return { coin: null, retry: asset.isError ? () => void asset.refetch() : null };
}
