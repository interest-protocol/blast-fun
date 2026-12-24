"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { HOME_DEFAULT_WINDOW, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { appHomeQuery } from "../app-home-client";
import { LAUNCHES_WINDOW } from "../app-home-model";
import { useCoinReads } from "../use-following-rows";
import { boardCoins, lastSaid, salesOffBoard, withReadCoins, type BoardCoin } from "./posts-model";

const NO_ROWS: ReadonlyMap<string, BoardCoin> = new Map();

/**
 * Home's board coins by sale and by coin type. Posts reads the same public, CDN-cached board as
 * Launches (one shared cache entry, so no extra request when Launches already has it): opened
 * first, Posts had no board, and every post fell back to a bare price.
 */
export function useBoardCoins(): ReadonlyMap<string, BoardCoin> {
  const client = useAppQueryClient();
  const board = useQuery(appHomeQuery(LAUNCHES_WINDOW), client).data;
  return useMemo(() => board ? boardCoins(board.columns) : NO_ROWS, [board]);
}

/**
 * The coins the posts are about: the board's, and those it does not list read by id, so every coin has its figures and
 * its Buy whatever the news is. A page of posts changes the ids a batch asks for, and that is a new read: what a coin
 * said before stands until it is answered again, also when the read fails.
 */
export function usePostCoins(board: ReadonlyMap<string, BoardCoin>, items: readonly FeedItem[]): ReadonlyMap<string, BoardCoin> {
  const ids = useMemo(() => new Set(board === NO_ROWS ? [] : salesOffBoard(board, items)), [board, items]);
  const { coins, missing } = useCoinReads(ids, HOME_DEFAULT_WINDOW, true);
  const [said, setSaid] = useState<Readonly<{ from: readonly HomeCoin[]; coins: readonly HomeCoin[] }>>({ from: coins, coins });
  if (said.from !== coins) setSaid({ from: coins, coins: lastSaid(said.coins, coins, missing) });
  return useMemo(() => withReadCoins(board, said.coins), [board, said.coins]);
}
