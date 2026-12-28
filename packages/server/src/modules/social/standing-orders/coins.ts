import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { atMost } from "../app-orders/perps/venue-limits.ts";
import { readCoinMetadata } from "../portfolio/coin-metadata.ts";
import type { CoinNames, OrderCoin } from "./view.ts";

/** Coins that are looked for in one answer. The others get their names with the next one. */
const MOST_AT_ONCE = 50;
const KEPT = 5_000;
/** For everybody on this process. Who finds no place asks the next source, and shows no amount when none is left. */
const INDEX_READS = 2;
const CHAIN_READS = 10;

/** Symbols and decimals: our list, then our index, then the chain, for coins of other launchpads. They never change, so they are kept. */
export function createOrderCoins({ database, onChain }: Readonly<{
  database: () => ReadableDatabase;
  /** Null when Sui has no metadata of that coin. */
  onChain: (coinType: string) => Promise<OrderCoin | null>;
}>) {
  const kept = new Map<string, OrderCoin>();
  /** Coins that somebody looks for now. Others who need them wait for the same look. */
  const looking = new Map<string, Promise<void>>();
  const inIndex = atMost(INDEX_READS, { venue: "index", kind: "order_coins" });
  const inChain = atMost(CHAIN_READS, { venue: "sui", kind: "order_coins" });

  function keep(type: string, coin: OrderCoin): void {
    kept.set(type, coin);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  }
  const known = (types: readonly string[]): CoinNames =>
    new Map(types.flatMap((type) => { const coin = coreCoin(type) ?? kept.get(type); return coin ? [[type, { symbol: coin.symbol, decimals: coin.decimals }] as const] : []; }));

  async function look(types: readonly string[]): Promise<void> {
    // The index may be away. The chain has every coin.
    const indexed = await inIndex(() => readCoinMetadata(database(), types)).catch(() => new Map());
    for (const [type, { symbol, decimals }] of indexed) if (decimals !== null) keep(type, { symbol, decimals });
    const queue = types.filter((type) => !kept.has(type));
    await Promise.all(Array.from({ length: CHAIN_READS / 2 }, async () => {
      for (let type = queue.shift(); type !== undefined; type = queue.shift()) {
        const wanted = type;
        const coin = await inChain(() => onChain(wanted)).catch(() => null);
        if (coin) keep(wanted, coin);
      }
    }));
  }
  return {
    /** What is here already. */
    known,
    /** Looks for the others. Each one it finds is `known` from then on. */
    async find(types: readonly string[]): Promise<void> {
      const have = known(types);
      const wanted = types.filter((type) => !have.has(type)).slice(0, MOST_AT_ONCE);
      const mine = wanted.filter((type) => !looking.has(type));
      if (mine.length > 0) {
        const found = look(mine).finally(() => { for (const type of mine) looking.delete(type); });
        for (const type of mine) looking.set(type, found);
      }
      await Promise.all(new Set(wanted.map((type) => looking.get(type))));
    },
  };
}
export type OrderCoins = ReturnType<typeof createOrderCoins>;
