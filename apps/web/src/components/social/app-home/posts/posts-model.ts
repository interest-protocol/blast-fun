/*
 * The coins of the Theses tab: what Home's board and its reads by id say about each one. Pure, so it is tested without a DOM.
 */
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import type { FeedItemPresale } from "@blast/core/web/contracts/items.ts";
import type { Move } from "#web/components/blast-ui/kit/Delta.tsx";
import type { Standouts } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { PostTrading } from "#web/components/blast-ui/blocks/home/posts/post.ts";

import { followingColumn, homeRow } from "../app-home-following";
import { statKey } from "../app-home-live";
import { homeCoinKey } from "../../coin-home/home-model";

/** A coin's figures from Home's live read, and its one-tap buy when it has one. */
export type LiveCoin = Readonly<{
  marketCap: string | null;
  price: string | null;
  change: Move | null;
  spark: readonly number[] | null;
  /** The curve's fill, 0–100, while it fills. */
  curve: number | null;
  tick?: number;
  /** Figures at the top of the coins on screen: pink. */
  standout?: Standouts | undefined;
  /** Null: nothing to buy now (trading off, sale closed, or a pay coin other than SUI or USDC). */
  buy: PostTrading["quickBuy"];
  sell?: PostTrading["quickSell"];
}>;

type Raise = Pick<FeedItemPresale, "lifecycle" | "start_ms" | "end_ms" | "raised" | "raise_target">;

/**
 * How full a raising sale is, in whole percent, rounded down; null for any other. The board's rule (`raisingSales`), so
 * its answer adds or takes no bar.
 */
export function saleFill({ lifecycle, start_ms, end_ms, raised, raise_target }: Raise, nowMs: number): number | null {
  const [paid, target] = [BigInt(raised), BigInt(raise_target)];
  const raising = lifecycle === "funded" || (lifecycle === "open" && start_ms <= nowMs && (nowMs < end_ms || paid >= target));
  if (!raising || target === 0n) return null;
  return paid >= target ? 100 : Number((paid * 100n) / target);
}

/** A coin on Home's board, and the column it stands in. One read by its sale has the raise beside it, which the board gives as a share. */
export type BoardCoin = Readonly<{ row: AppHomeCoin; column: AppHomeColumn; raise?: Raise }>;

/** The board's coins by coin type and, for a coin with a sale, by its sale too: one object under both names. */
export function boardCoins(columns: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[]>>): ReadonlyMap<string, BoardCoin> {
  const coins = new Map<string, BoardCoin>();
  for (const column of ["new", "graduating", "graduated"] as const) {
    for (const row of columns[column]) {
      const coin = { row, column };
      coins.set(statKey(row.coin_type), coin);
      if (row.presale_id !== null) coins.set(row.presale_id, coin);
    }
  }
  return coins;
}

/** What each coin last said, `now` being the newest answers: a coin they leave out stands as it was, unless they say it is gone. */
export function lastSaid(before: readonly HomeCoin[], now: readonly HomeCoin[], gone: readonly string[]): readonly HomeCoin[] {
  const answered = new Set([...now.map(homeCoinKey), ...gone]);
  return [...now, ...before.filter((coin) => !answered.has(homeCoinKey(coin)))];
}

/** What a coin stands under in these maps: its sale, else its type. */
export function boardCoinKey({ presale_id, coin_type }: Readonly<{ presale_id: string | null; coin_type: string }>): string {
  return presale_id ?? statKey(coin_type);
}

/** The board's coins and those read by id beside them. The board's own row stands. */
export function withReadCoins(board: ReadonlyMap<string, BoardCoin>, read: readonly HomeCoin[]): ReadonlyMap<string, BoardCoin> {
  const coins = new Map(board);
  for (const coin of read) {
    const key = boardCoinKey(coin);
    if (coins.has(key)) continue;
    const row = homeRow(coin);
    coins.set(key, { row, column: followingColumn(row), ...(coin.sale ? { raise: { ...coin.sale, lifecycle: coin.lifecycle } } : {}) });
  }
  return coins.size === board.size ? board : coins;
}
