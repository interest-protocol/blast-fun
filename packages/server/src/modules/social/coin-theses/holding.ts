import { exactDecimal, unitsAt } from "@blast/core/lib/exact-amount.ts";
import type { ThesisHolding } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import type { PadProfit, PadReader } from "../pads/read.ts";
import type { PositionEvidence } from "./position.ts";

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
 * What the author has in the coin now: `held` by the `wallets` whose position is shown, and when each of them last traded
 * it (`newest`). `profits` are the coin's traders among them, each with what it held then and its last trade by then. The
 * profit is said only when it is of the same trades, wallet by wallet, and of exactly `held`. Otherwise a trade came
 * between the two reads, or a wallet has coins and no trades, and it would be of something else.
 */
export function thesisHoldingOf({ held, newest }: Pick<PositionEvidence, "held" | "newest">, wallets: readonly string[], profits: ReadonlyMap<string, PadProfit> | null): ThesisHolding {
  const traded = wallets.flatMap((wallet) => profits?.get(wallet) ?? []);
  const whole = traded.length > 0 && wallets.every((wallet) => profits?.get(wallet)?.tradedMs === newest[wallet])
    && traded.reduce((sum, row) => sum + BigInt(row.balance), 0n) === BigInt(held);
  const [profit, bought] = whole ? [micros(traded.map((row) => row.profitUsd)), micros(traded.map((row) => row.boughtUsd))] : [null, null];
  return {
    balance_atoms: held,
    profit_usd: profit === null ? null : dollars(profit),
    profit_bps: profit !== null && bought ? Math.round(Number(profit) / Number(bought) * 10_000) : null,
  };
}

/** A wallet whose profit could not be read. It keeps its author's from being added up without it. */
const UNREAD: PadProfit = { balance: "0", tradedMs: null, boughtUsd: null, profitUsd: null };

/** Ours: a card can do without its profit, so a slow read leaves it out and never holds the answer. */
export const PROFITS_BUDGET_MS = 1_500;
/** What a wallet made on a coin, by address and of nobody by name, is reused this long beside a balance read now. */
export const THESIS_PROFITS_TTL_MS = 10_000;
/** Ours: how many coins this process asks blast-infra about at once. A read still waiting when its answer's budget ends is never made. */
const PROFITS_AT_ONCE = 6;

export function createThesisProfits(read: PadReader["profits"], now = Date.now): PadReader["profits"] {
  const cache = createReadCache<PadProfit | null>(THESIS_PROFITS_TTL_MS, 4_096, now);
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
        return found ? found.get(wallet) ?? null : UNREAD;
      });
      return [wallet, profit] as const;
    }));
    return new Map(rows.flatMap(([wallet, profit]) => profit ? [[wallet, profit] as const] : []));
  };
}
