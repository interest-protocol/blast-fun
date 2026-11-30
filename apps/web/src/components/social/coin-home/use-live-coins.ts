"use client";

import { useMemo, useState } from "react";

import { savedListContent, useListContent } from "#web/components/blast-ui/list-restoration.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

import { homeCoinKey } from "./home-model";

/** A held row can outlive the HTTP page that provided it. */
export type RankedCoin<T extends Identity = HomeCoin> = T & Readonly<{ readCheckpoint?: number; readAsOf?: number; retainedMarketAsOf?: number | null }>;
type Identity = Pick<HomeCoin, "presale_id" | "coin_type">;
type RankingOptions = Readonly<{ paused?: boolean; revision?: number; holdIncoming?: boolean; checkpoint?: number; asOf?: number }>;

function freshValues<T extends Identity>(coins: readonly RankedCoin<T>[], latest: readonly RankedCoin<T>[] | undefined): readonly RankedCoin<T>[] {
  const fresh = new Map((latest ?? []).map(coin => [homeCoinKey(coin), coin]));
  return coins.map(coin =>
    fresh.get(homeCoinKey(coin)) ?? keepHeldCoin(coin));
}

function keepHeldCoin<T extends Identity>(coin: RankedCoin<T>): RankedCoin<T> {
  if ("retainedMarketAsOf" in coin) return coin;
  return { ...coin, retainedMarketAsOf: coin.readAsOf ?? null };
}

/** Membership of this page, independent of changes to rank or to a coin's figures. */
export function incomingCoinCount(shown: readonly Identity[], latest: readonly Identity[]): number {
  const incoming = new Set(latest.map(homeCoinKey));
  for (const coin of shown) incoming.delete(homeCoinKey(coin));
  return incoming.size;
}

type RankingState<T extends Identity> = Readonly<{
  revision: number;
  from: readonly RankedCoin<T>[] | undefined;
  coins: readonly RankedCoin<T>[];
}>;

function shouldAdopt<T extends Identity>(shown: RankingState<T>, latest: readonly RankedCoin<T>[] | undefined, options: RankingOptions): latest is readonly RankedCoin<T>[] {
  if (!latest) return false;
  if (shown.from === undefined || shown.revision !== options.revision) return true;
  if (options.paused || shown.from === latest) return false;
  return !options.holdIncoming || shown.coins.length === 0 || incomingCoinCount(shown.coins, latest) === 0;
}

/** Hold positions when paused, but keep the last observed values. View changes and explicit updates adopt the whole result. */
export function useLiveCoins<T extends Identity>(read: readonly T[] | undefined, key: string, { paused = false, revision = 0, holdIncoming = false, checkpoint, asOf }: RankingOptions = {}): readonly RankedCoin<T>[] {
  const latest = useMemo(() => checkpoint === undefined && asOf === undefined
    ? read
    : read?.map(coin => ({ ...coin, readCheckpoint: checkpoint, readAsOf: asOf })), [read, checkpoint, asOf]);
  const [shown, setShown] = useState(() => ({
    key, revision, from: latest, seen: latest,
    coins: freshValues(savedListContent<readonly RankedCoin<T>[]>(key) ?? latest ?? [], latest),
  }));
  let current = shown;
  const newView = shown.key !== key;
  const adopt = shouldAdopt(shown, latest, { paused, revision, holdIncoming });
  if (newView || adopt || shown.seen !== latest || shown.revision !== revision) {
    const order = newView ? latest ?? savedListContent<readonly RankedCoin<T>[]>(key) ?? [] : adopt ? latest : shown.coins;
    current = {
      key, revision, from: newView || adopt ? latest : shown.from, seen: latest,
      coins: freshValues(order, latest),
    };
    setShown(current);
  }
  useListContent(key, current.coins, saved => setShown({ key, revision, from: latest, seen: latest, coins: freshValues(saved, latest) }));
  return current.coins;
}
