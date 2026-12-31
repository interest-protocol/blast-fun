import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coreCoin, trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { AppTrendingItem } from "@blast/core/modules/social/contracts/app-trending.ts";
import { chainViewsOnly } from "@blast/core/modules/social/presales/sql.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { readAsOf } from "@blast/server/modules/social/items/index.ts";

import { dayOpenAt, PRICE_FIGURES_SQL } from "../prices/history.ts";

export type ListedRow = Extract<AppTrendingItem, { kind: "large_coin" }>;
type Figures = Readonly<{ ord: number; price_usd: string | null; price_as_of_ms: string | null; at_24h: string | null; at_24h_as_of_ms: string | null }>;

const DAY_MS = 86_400_000;
/** Later the database gives no price at all. */
const MOST_LAG_MS = 30_000;
/** Twice what Blast's list has. */
const MOST_COINS = 100;

/** The first large coins, and every coin of Blast's list with a pool that we follow. A coin that the list lacks isn't here. */
function namedCoins(firstTypes: readonly string[]) {
  const first = firstTypes.flatMap((type) => coreCoin(type) ?? []);
  const others = trackedPoolCoins().filter(({ coinType }) => !first.some((coin) => coin.coinType === coinType));
  return [...first, ...others].slice(0, MOST_COINS).map(({ coinType, symbol, name, logoUrl, trackingStartedAtMs }) => ({
    /** Its prices count from here on. */
    fromMs: trackingStartedAtMs ?? 0,
    row: { coin_type: coinType, symbol, name, logo_url: logoUrl.startsWith("https://") ? logoUrl : null },
  }));
}

/** Those of them that have a price now, with it. One statement for all. No price at all is an error, not an empty list. */
export async function readListedRows(database: ReadableDatabase, nowMs: number, firstTypes: readonly string[]): Promise<readonly ListedRow[]> {
  const db = chainViewsOnly(database);
  const asOf = await readAsOf(db);
  if (!asOf || asOf.lag_ms > MOST_LAG_MS) throw new Error("The prices are behind the chain.");
  const clockMs = Math.min(asOf.timestamp_ms, nowMs);
  const coins = namedCoins(firstTypes);
  const { rows } = await db.read<Figures>(PRICE_FIGURES_SQL, [coins.map(({ row }) => row.coin_type), clockMs - DAY_MS, dayOpenAt(clockMs)]);
  const priced = rows.flatMap((figures): ListedRow[] => {
    const { fromMs, row } = coins[figures.ord - 1]!;
    const [price, at] = [figures.price_usd, Number(figures.price_as_of_ms)];
    if (price === null || !(Number(price) > 0) || !(at > 0) || at < fromMs) return [];
    const before = Number(figures.at_24h_as_of_ms) >= fromMs ? figures.at_24h?.split(" ")[1] ?? null : null;
    return [{ kind: "large_coin", ...row, price_usd: price, price_at_ms: at, change_24h_bps: changeBps(price, before), people_24h: null }];
  });
  observeMetric("app_trending.listed", { coins: coins.length, priced: priced.length });
  if (priced.length === 0) throw new Error("No listed coin has a price.");
  return priced;
}
