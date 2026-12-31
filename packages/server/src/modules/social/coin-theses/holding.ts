import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { exactDecimal, unitsAt } from "@blast/core/lib/exact-amount.ts";
import type { ThesisHolding } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import type { PadProfit, PadReader } from "../pads/read.ts";

/** Dollars, gains and losses together, in millionths. Null when any is not known. */
function micros(amounts: readonly (string | null)[]): bigint | null {
  let total = 0n;
  for (const amount of amounts) {
    const loss = amount?.startsWith("-");
    const exact = exactDecimal(loss ? amount!.slice(1) : amount);
    if (!exact) return null;
    const units = unitsAt(exact, 6, "half-up");
    total += loss ? -units : units;
  }
  return total;
}

/** Cents, rounded: "-12.34". */
const dollars = (amount: bigint) => (Number(amount) / 1e6).toFixed(2).replace(/^-0\.00$/, "0.00");

/**
 * $1-$3 parallel arrays: a wallet, a coin, the checkpoint its profit is of. Those whose coins moved or were traded after
 * it. Coins sent away and got back leave the balance as it was, but not what they cost. A trade is asked for by itself,
 * as one that buys and sells alike changes no balance. The newest is the one of the highest checkpoint: several
 * checkpoints can have one time.
 */
export const MOVED_SINCE_SQL = `SELECT k.owner, k.coin_type
  FROM unnest($1::text[], $2::text[], $3::bigint[]) AS k(owner, coin_type, through_checkpoint)
  WHERE EXISTS (SELECT 1 FROM chain_read_v1.wallet_coin_changes c
      WHERE c.owner = k.owner AND c.coin_type = k.coin_type AND c.checkpoint > k.through_checkpoint)
    OR (SELECT a.checkpoint FROM chain_read_v1.activity a
      WHERE a.actor = k.owner AND a.coin_type = k.coin_type AND a.kind IN ('trade_buy', 'trade_sell', 'trade_unresolved')
      ORDER BY a.timestamp_ms DESC, a.checkpoint DESC LIMIT 1) > k.through_checkpoint`;
assertChainReadThroughViews(MOVED_SINCE_SQL);

/** One coin's profits by wallet. */
type CoinProfits = ReadonlyMap<string, PadProfit>;

/** `profits` by coin, without the wallets whose coins moved since. Asked after the balances they will stand beside. */
export async function withoutMoved(db: ReadableDatabase, profits: ReadonlyMap<string, CoinProfits>): Promise<ReadonlyMap<string, CoinProfits>> {
  const known = [...profits].flatMap(([coin, wallets]) => [...wallets].flatMap(([wallet, { checkpoint }]) => checkpoint === null ? [] : [{ wallet, coin, checkpoint }]));
  if (known.length === 0) return new Map();
  const { rows } = await db.read<{ owner: string; coin_type: string }>(MOVED_SINCE_SQL, [known.map((key) => key.wallet), known.map((key) => key.coin), known.map((key) => key.checkpoint)]);
  const moved = new Set(rows.map((row) => `${row.owner} ${row.coin_type}`));
  return new Map([...profits].map(([coin, wallets]) =>
    [coin, new Map([...wallets].filter(([wallet, { checkpoint }]) => checkpoint !== null && !moved.has(`${wallet} ${coin}`)))]));
}

/**
 * What the author has in the coin now: `held` by the `wallets` whose position is shown. The profit is said only when it
 * is known of every one of them (`withoutMoved`), at one checkpoint, and of exactly `held`: added up from two, the price
 * may have moved between them, and the sum was never true.
 */
export function thesisHoldingOf(held: string, wallets: readonly string[], profits: CoinProfits | undefined): ThesisHolding {
  const all = wallets.flatMap((wallet) => profits?.get(wallet) ?? []);
  const traded = all.filter((row) => row.traded);
  const whole = all.length === wallets.length && new Set(all.map((row) => row.checkpoint)).size === 1 && traded.length > 0 && traded.reduce((sum, row) => sum + BigInt(row.balance), 0n) === BigInt(held);
  const [profit, bought] = whole ? [micros(traded.map((row) => row.profitUsd)), micros(traded.map((row) => row.boughtUsd))] : [null, null];
  return {
    balance_atoms: held,
    profit_usd: profit === null ? null : dollars(profit),
    profit_bps: profit !== null && bought ? Math.round(Number(profit) / Number(bought) * 10_000) : null,
  };
}

/** A wallet whose profit could not be read. It keeps its author's from being added up without it. */
const UNREAD: PadProfit = { checkpoint: null, traded: false, balance: "0", boughtUsd: null, profitUsd: null };

/** Ours: a card can do without its profit, so a slow read leaves it out and never holds the answer. */
export const PROFITS_BUDGET_MS = 1_500;
/** What a wallet made on a coin, by address and of nobody by name, is reused this long beside a balance read now. */
export const THESIS_PROFITS_TTL_MS = 10_000;
/** Ours: how many coins this process asks blast-infra about at once. A read still waiting when its answer's budget ends is never made. */
const PROFITS_AT_ONCE = 6;

export function createThesisProfits(read: PadReader["profits"], now = Date.now): PadReader["profits"] {
  const cache = createReadCache<PadProfit>(THESIS_PROFITS_TTL_MS, 4_096, now);
  const slots = createSemaphore(PROFITS_AT_ONCE);
  return async (coin, wallets) => {
    const missing: string[] = [];
    let batch: ReturnType<PadReader["profits"]> | undefined;
    // The cache starts every load before the first of them goes on, so one read asks for all that are missing.
    const readMissing = async () => {
      const release = await slots.acquire(PROFITS_BUDGET_MS);
      try {
        return await read(coin, missing);
      } finally {
        release();
      }
    };
    const rows = await Promise.all(wallets.map(async (wallet) => {
      const profit = await cache.read(JSON.stringify([coin.coin_type, wallet]), async () => {
        missing.push(wallet);
        const found = await (batch ??= Promise.resolve().then(readMissing));
        return found?.get(wallet) ?? UNREAD;
      });
      return [wallet, profit] as const;
    }));
    return new Map(rows);
  };
}
