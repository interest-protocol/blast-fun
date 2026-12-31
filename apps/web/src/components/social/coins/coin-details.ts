"use client";

import { useQuery } from "@tanstack/react-query";
import { atomsValue } from "@blast/core/web/format.ts";

import { suiNode } from "#web/lib/sui-address-input.ts";
import { retryOnce } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { amountsUnknown, type CoinDetails, type WalletCoinView } from "./coin-model.ts";

const READ_MS = 5_000;

/** A coin's decimals as Sui has them; null when Sui itself has none. Not `core.getCoinMetadata`: that says null for a failed read too. */
async function readDecimals(coinType: string, signal: AbortSignal): Promise<number | null> {
  const node = await suiNode();
  try {
    const { response } = await node.stateService.getCoinInfo({ coinType }, { abort: AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]) });
    return response.metadata?.decimals ?? null;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "NOT_FOUND") return null;
    throw error;
  }
}

/** `coin` with its decimals, asked of Sui where the wallet read came without them. `none`: it has none there either, so only all of it can be sent. */
export function useCoinDetails<Coin extends WalletCoinView | null>(coin: Coin, enabled: boolean): Readonly<{ coin: Coin; details: CoinDetails; retry: () => void }> {
  const unknown = coin !== null && amountsUnknown(coin);
  const type = coin?.coinType ?? "";
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: queryKeys.coinDecimals(type),
    queryFn: ({ signal }) => readDecimals(type, signal),
    enabled: enabled && unknown,
    staleTime: Infinity,
    retry: retryOnce,
  }, useAppQueryClient());
  const retry = () => void refetch();
  if (!unknown) return { coin, details: "known", retry };
  if (data === null) return { coin, details: "none", retry };
  if (data === undefined) return { coin, details: isError && !isFetching ? "failed" : "reading", retry };
  return { coin: { ...coin, decimals: data, metadataAvailable: true, amount: atomsValue(coin.atoms, data) ?? 0 }, details: "known", retry };
}
