"use client";

import { useQuery } from "@tanstack/react-query";

import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useAsset } from "#web/components/launchpad/trade/orders/order-asset.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { coinPageQuery } from "../coin-home/home-client.ts";
import { homeBuyRoute, tradeCoinOf } from "../coin-home/home-model.ts";
import { emptyCoinView, type WalletCoinView } from "../coins/coin-model.ts";
import { canTrade, openPresaleOf, presaleOf } from "../coins/pay-route.ts";
import { tradableCoinView } from "../coins/swap-model.ts";
import { useLiveTradeCoin } from "../coins/use-live-trade-coin.ts";

/** The page's coin: its name, decimals and mark. `retry` is there once no read could name it. */
export type TradeCoin = Readonly<{ coin: WalletCoinView | null; retry: (() => void) | null }>;

const isCoin = (coinType: string) => (coin: Readonly<{ coin_type: string }>) => coinKey(coin.coin_type) === coinType;

/** A sale with nothing to buy right now has no market either: it has not opened yet, or it is over. */
export function homeCoinView(home: HomeCoin, nowMs: number): WalletCoinView {
  const route = homeBuyRoute(home, nowMs);
  const coin = tradeCoinOf(home, route ?? "swap");
  const noMarket = route === null && home.presale_id !== null && home.lifecycle !== "migrated";
  return tradableCoinView(noMarket ? { ...coin, in_presale: false } : coin);
}

/** The coin as it stands now: one in presale is followed until it trades. */
export function useTradeCoin(coinType: string | null, known: readonly WalletCoinView[]): TradeCoin {
  const { coin, retry } = useNamedCoin(coinType, known);
  return { coin: useLiveTradeCoin(coin, presaleOf(coin) !== null), retry };
}

/** `known`: coins a list on the page already named, so a press on a row waits for nothing. */
function useNamedCoin(coinType: string | null, known: readonly WalletCoinView[]): TradeCoin {
  const client = useAppQueryClient();
  const listed = coinType === null ? undefined : coreCoin(coinType);
  const held = known.find((coin) => coinKey(coin.coinType) === coinType) ?? null;
  // A wallet's read of a coin that cannot trade does not say whether its presale is open; the coin page's read does.
  const named = held && canTrade(held) ? held : (listed && emptyCoinView(listed)) ?? null;
  // The coin page's own read, which the market card needs as well.
  const row = useQuery(coinPageQuery({ coinType: named ? null : coinType }), client);
  const home = coinType === null ? undefined : row.data?.coins.find(isCoin(coinType));
  // Neither Home nor the coin list knows it: the chain does.
  const onChain = coinType !== null && !named && !held && !home && !row.isPending;
  const asset = useAsset(coinType ?? "", onChain);

  if (named) return { coin: named, retry: null };
  return readCoin({ home, held, row, asset });
}

/** The coin as the reads name it: Home first, then the wallet, then the chain. */
function readCoin({ home, held, row, asset }: Readonly<{
  home: HomeCoin | undefined; held: WalletCoinView | null; row: Readonly<{ isPending: boolean; dataUpdatedAt: number }>; asset: ReturnType<typeof useAsset>;
}>): TradeCoin {
  if (home) return { coin: homeCoinView(home, row.dataUpdatedAt), retry: null };
  if (held && (openPresaleOf(held) || !row.isPending)) return { coin: held, retry: null };
  if (asset.data) {
    const { coinType: type, symbol, decimals, iconUrl } = asset.data;
    return { coin: tradableCoinView({ coin_type: type, symbol, name: symbol, decimals, icon_url: iconUrl, usd_price: null, presale_id: null }), retry: null };
  }
  return { coin: null, retry: asset.isError ? () => void asset.refetch() : null };
}
