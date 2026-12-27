import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { toUsd } from "@blast/core/modules/social/items/decimal.ts";
import { readThesisCoins } from "../coin-theses/coins.ts";
import type { HoldersReadContext } from "../home/holders.ts";
import { optionalWithinBudget } from "../optional-source.ts";
import type { PadReader } from "../pads/read.ts";
import type { SentCoin } from "./store.ts";

const SALE_COIN_SQL = "SELECT p.sale_token FROM chain_read_v1.presales p WHERE p.presale_id = $1";
assertChainReadThroughViews(SALE_COIN_SQL);

/** How long a send waits for each read of its coin. */
const COIN_BUDGET_MS = 1_000;

/** A coin key (a presale id or a coin type) as a message keeps it. A read that fails or is late is an unknown, never an error. */
export async function readSentCoin(
  db: ReadableDatabase,
  pads: PadReader,
  coinKey: string,
  context: Readonly<{ nowMs: number }> & Pick<HoldersReadContext, "trackedPoolMarket">,
): Promise<SentCoin> {
  const isType = coinKey.includes("::");
  const listed = await optionalWithinBudget("message_market_cap", async () => {
    const coinType = isType ? coinKey : (await db.read<{ sale_token: string | null }>(SALE_COIN_SQL, [coinKey])).rows[0]?.sale_token;
    return coinType ? (await readThesisCoins(db, [coinType], context)).get(coinType) ?? null : null;
  }, COIN_BUDGET_MS, null);
  if (listed || !isType) return { marketCapUsd: listed?.market_cap_usd ?? null, onPad: false };
  return optionalWithinBudget<SentCoin>("message_pad_coin", async () => {
    const coin = await pads.coin(coinKey);
    return { marketCapUsd: coin?.market_cap_usd ? toUsd(coin.market_cap_usd) : null, onPad: coin !== null };
  }, COIN_BUDGET_MS, { marketCapUsd: null, onPad: null });
}
