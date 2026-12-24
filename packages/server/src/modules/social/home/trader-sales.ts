import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { TRADER_COIN_SALES, type TraderCoinSales } from "@blast/core/modules/social/contracts/trader-results.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import { readSharedWallets } from "@blast/server/modules/social/coin-theses/shared-wallets.ts";
import { costBasisBook, type CostBasisLedger } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import { readPnlBook, sum, usd } from "@blast/server/modules/social/portfolio/pnl.ts";
import { readWalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import { readListedTrader } from "./trader-pnl.ts";

type Sale = Readonly<{ wallet: string; at: string; atoms: bigint; cost: bigint; gain: bigint }>;

/**
 * Each sale of one launch, the oldest first: the bought part, as the account's figure counts it (`pnlHistory`). A sale
 * over several pools is one. None when one of them made something nobody knows.
 */
export function salesOf(ledger: CostBasisLedger, assetId: string): readonly Sale[] {
  const sales: Sale[] = [];
  let unknown = false;
  let wallet = "";
  let at = "";
  costBasisBook(ledger, {
    beforeRow(row) {
      wallet = row.actor;
      at = row.timestamp_ms ?? "";
    },
    onBuy() {},
    onSale(coin, cost, gain, atoms) {
      if (coin.asset_id !== assetId) return;
      if (gain === null) unknown = true;
      else if (atoms > 0n) {
        const last = sales.at(-1);
        if (last?.at === at) sales[sales.length - 1] = { ...last, atoms: last.atoms + atoms, cost: last.cost + cost, gain: last.gain + gain };
        else sales.push({ wallet, at, atoms, cost, gain });
      }
    },
  });
  return unknown ? [] : sales;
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

/** The sales behind one coin's line of a listed account, or null when its lists do not name the coin. */
export async function readTraderSales(replica: ReadableDatabase, primary: ReadableDatabase, lister: SocialAccountWalletLister, callsign: string, coin: string): Promise<TraderCoinSales | null> {
  const trader = await readListedTrader(replica, primary, callsign);
  // The history is long to read: only for a coin that has a line.
  if (!trader || ![...trader.results.wins.coins, ...trader.results.losses.coins].some(({ coin_type }) => coin_type === coin)) return null;
  const addresses = (await lister.wallets(trader.account_id)).map(({ address }) => address);
  const { ledger, metadata } = await readPnlBook(replica, addresses, await readWalletHoldings(replica, addresses), true);
  const asset = metadata.find(({ coin_type }) => coin_type === coin);
  const sales = asset ? salesOf(ledger, asset.launch_id ?? asset.presale_id!) : [];
  // A transaction names the wallet that sent it, so only sales of the wallets the account shows are listed. `total` counts them all.
  const shown = (await readSharedWallets(primary, new Map([[trader.account_id, addresses]]))).get(trader.account_id)!;
  const newest = sales.filter(({ wallet }) => shown.includes(wallet)).slice(-TRADER_COIN_SALES).reverse();
  const { rows } = await replica.read<{ wallet: string; at: string; position: string; digest: string }>(PLACES_SQL,
    [newest.map(({ wallet }) => wallet), newest.map(({ at }) => at), coin]);
  const places = new Map(rows.map((row) => [row.wallet + row.at, row]));
  return { total: sales.length, sales: newest.flatMap(({ wallet, at, atoms, cost, gain }) => {
    const place = places.get(wallet + at);
    if (!place) return [];
    const cost_usd = usd(cost);
    const pnl_usd = usd(gain);
    return [{ position: place.position, digest: place.digest, timestamp_ms: Number(at), amount: atoms.toString(),
      cost_usd, sold_usd: sum([cost_usd, pnl_usd])!, pnl_usd }];
  }) };
}
