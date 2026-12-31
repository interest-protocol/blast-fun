"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_WINDOW, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { appHomeQuery } from "../app-home-client";
import { LAUNCHES_WINDOW } from "../app-home-model";
import { homeCoinKey } from "../../coin-home/home-model";
import { useCoinReads } from "../use-following-rows";
import { boardCoinKey, boardCoins, lastSaid, salesOffBoard, withReadCoins, type BoardCoin } from "./posts-model";

const NO_ROWS: ReadonlyMap<string, BoardCoin> = new Map();
/** A page without Home's board, where every coin is read by id. */
const NO_BOARD: ReadonlyMap<string, BoardCoin> = new Map();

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

/** The coins the posts are about. */
export function usePostCoins(board: ReadonlyMap<string, BoardCoin>, items: readonly FeedItem[]): ReadonlyMap<string, BoardCoin> {
  return useCoinsBeside(board, useMemo(() => new Set(board === NO_ROWS ? [] : salesOffBoard(board, items)), [board, items]));
}

/** What a coin is read and found by. */
export type CoinKey = Pick<ThesisCard["coin"], "coin_type" | "presale_id">;
type AboutCoin = Readonly<{ coin: CoinKey }>;

/** The coins the theses are about, each under its `boardCoinKey`. */
export function useThesisCoins(theses: readonly AboutCoin[], board: ReadonlyMap<string, BoardCoin> = NO_BOARD): ReadonlyMap<string, BoardCoin> {
  return useCoinsBeside(board, useMemo(() => new Set(board === NO_ROWS ? [] : theses.flatMap(({ coin }) => board.has(boardCoinKey(coin)) ? [] : [homeCoinKey(coin)])), [board, theses]));
}

/** The rows of the theses' coins, each once, for one set of live figures. */
export function useThesisRows(theses: readonly AboutCoin[], coins: ReadonlyMap<string, BoardCoin>): readonly AppHomeCoin[] {
  return useMemo(() => [...new Set(theses.flatMap(({ coin }) => coins.get(boardCoinKey(coin))?.row ?? []))], [theses, coins]);
}

/**
 * The board's coins, and those it does not list read by id, so every coin has its figures and its Buy whatever the news
 * is. A page of posts changes the ids a batch asks for, and that is a new read: what a coin said before stands until it
 * is answered again, also when the read fails.
 */
function useCoinsBeside(board: ReadonlyMap<string, BoardCoin>, ids: ReadonlySet<string>): ReadonlyMap<string, BoardCoin> {
  const { coins, missing } = useCoinReads(ids, HOME_DEFAULT_WINDOW, true);
  const [said, setSaid] = useState<Readonly<{ from: readonly HomeCoin[]; coins: readonly HomeCoin[] }>>({ from: coins, coins });
  if (said.from !== coins) setSaid({ from: coins, coins: lastSaid(said.coins, coins, missing) });
  return useMemo(() => withReadCoins(board, said.coins), [board, said.coins]);
}
