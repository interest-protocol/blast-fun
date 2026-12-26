import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { TRADER_COIN_SALES, type TraderCoinSales } from "@blast/core/modules/social/contracts/trader-results.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import { readSharedWallets } from "@blast/server/modules/social/coin-theses/shared-wallets.ts";
import { costBasisBook, type CostBasisLedger } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import { readPnlBook, sum, usd } from "@blast/server/modules/social/portfolio/pnl.ts";
import { readWalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import type { ReadCache } from "@blast/server/modules/social/read-cache.ts";
import { readListedTrader, type ListedTrader } from "./trader-pnl.ts";

type Sale = Readonly<{ wallet: string; at: string; atoms: bigint; cost: bigint; gain: bigint }>;
/** How many sales of a coin the account made, and the newest of the wallets it shows. */
type CoinSales = Readonly<{ total: number; newest: readonly Sale[] }>;
/** By coin type, for each coin of a listed account's wins and losses. */
export type TraderSales = ReadonlyMap<string, CoinSales>;

/**
 * Each launch's sales, the oldest first: the bought part, as the account's figure counts it (`pnlHistory`). A sale over
 * several pools is one. A launch is left out when one of its sales made something nobody knows.
 */
export function salesOf(ledger: CostBasisLedger): ReadonlyMap<string, readonly Sale[]> {
  const launches = new Map<string, Sale[]>();
  const unknown = new Set<string>();
  let wallet = "";
  let at = "";
  costBasisBook(ledger, {
    beforeRow(row) {
      wallet = row.actor;
      at = row.timestamp_ms ?? "";
    },
    onBuy() {},
    onSale({ asset_id }, cost, gain, atoms) {
      if (gain === null) unknown.add(asset_id);
      if (gain === null || atoms === 0n) return;
      const sales = launches.get(asset_id) ?? [];
      const last = sales.at(-1);
      if (last?.at === at) sales[sales.length - 1] = { ...last, atoms: last.atoms + atoms, cost: last.cost + cost, gain: last.gain + gain };
      else sales.push({ wallet, at, atoms, cost, gain });
      launches.set(asset_id, sales);
    },
  });
  for (const id of unknown) launches.delete(id);
  return launches;
}

/** A transaction names the wallet that sent it, so only sales of the wallets the account shows are listed. `total` counts them all. */
export function shownSales(sales: readonly Sale[], wallets: readonly string[]): CoinSales {
  return { total: sales.length, newest: sales.filter(({ wallet }) => wallets.includes(wallet)).slice(-TRADER_COIN_SALES).reverse() };
}

/** $1 wallets, $2 times, $3 coin: the transaction of each sale, and the last of its trades. */
const PLACES_SQL = `SELECT s.wallet, s.at::text, a.activity_id AS position, a.digest
  FROM unnest($1::text[], $2::bigint[]) AS s(wallet, at)
  CROSS JOIN LATERAL (
    SELECT a.activity_id, a.digest FROM chain_read_v1.activity a
    WHERE a.actor = s.wallet AND a.timestamp_ms = s.at AND a.coin_type = $3 AND a.kind = 'trade_sell'
    ORDER BY a.checkpoint DESC, a.tx_slot DESC, a.event_slot DESC, a.part DESC LIMIT 1
  ) a`;
assertChainReadThroughViews(PLACES_SQL);

type Reads = Readonly<{
  replica: ReadableDatabase;
  primary: ReadableDatabase;
  wallets: SocialAccountWalletLister;
  /** One listed account's lists, and the sales behind them, by callsign. */
  results?: ReadCache<ListedTrader | null>;
  sales?: ReadCache<TraderSales>;
}>;

function soldCoins({ results }: ListedTrader): readonly string[] {
  return [...results.wins.coins, ...results.losses.coins].map(({ coin_type }) => coin_type);
}

async function readTraderSales({ replica, primary, wallets }: Reads, trader: ListedTrader): Promise<TraderSales> {
  const addresses = (await wallets.wallets(trader.account_id)).map(({ address }) => address);
  const { ledger, metadata } = await readPnlBook(replica, addresses, await readWalletHoldings(replica, addresses), true);
  // A wallet that is still syncing, or one read ahead of the market: nothing is known yet, which is no empty list.
  if (ledger.truncated && !ledger.overLimit) throw new SocialRouteError("service_unavailable");
  const sales = salesOf(ledger);
  const shown = (await readSharedWallets(primary, new Map([[trader.account_id, addresses]]))).get(trader.account_id)!;
  const listed = soldCoins(trader);
  return new Map(metadata.filter(({ coin_type }) => listed.includes(coin_type))
    .map(({ coin_type, launch_id, presale_id }) => [coin_type, shownSales(sales.get(launch_id ?? presale_id!) ?? [], shown)]));
}

/**
 * The sales behind one coin's line of a listed account. The history is long to read: it is read once for all its coins,
 * and never for a coin its lists do not name, which is not found.
 */
export async function readCoinSales(reads: Reads, callsign: string, coin: string, readAt: (ms: number) => void): Promise<TraderCoinSales> {
  const cached = <Value>(cache: ReadCache<Value> | undefined, load: () => Promise<Value>) =>
    cache ? cache.read(callsign, load, (_age, at) => readAt(at)) : load();
  const trader = await cached(reads.results, () => readListedTrader(reads.replica, reads.primary, callsign));
  if (!trader || !soldCoins(trader).includes(coin)) throw new SocialRouteError("not_found");
  const { total, newest } = (await cached(reads.sales, () => readTraderSales(reads, trader))).get(coin) ?? { total: 0, newest: [] };
  const { rows } = await reads.replica.read<{ wallet: string; at: string; position: string; digest: string }>(PLACES_SQL,
    [newest.map(({ wallet }) => wallet), newest.map(({ at }) => at), coin]);
  const places = new Map(rows.map((row) => [row.wallet + row.at, row]));
  return { total, sales: newest.flatMap(({ wallet, at, atoms, cost, gain }) => {
    const place = places.get(wallet + at);
    if (!place) return [];
    const cost_usd = usd(cost);
    const pnl_usd = usd(gain);
    return [{ position: place.position, digest: place.digest, timestamp_ms: Number(at), amount: atoms.toString(),
      cost_usd, sold_usd: sum([cost_usd, pnl_usd])!, pnl_usd }];
  }) };
}
