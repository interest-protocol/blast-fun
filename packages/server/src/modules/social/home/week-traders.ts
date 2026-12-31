import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { WEEK_TRADERS_MAX, type WeekTraders } from "@blast/core/modules/social/contracts/week-traders.ts";
import { addressesOfAccountsSql } from "@blast/core/modules/social/presales/sql.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import { actorOf } from "@blast/server/modules/social/home/aggregate.ts";
import { readPeople } from "@blast/server/modules/social/home/coins.ts";
import { readHomeBounds } from "@blast/server/modules/social/home/sql.ts";
import { LEDGER_ACCOUNTS_PER_READ, SHARES_PORTFOLIO_SQL, addressesOfAccounts, readTraderCandidates } from "@blast/server/modules/social/home/traders.ts";
import { pnlAssetIds, pnlMarkets, readPnlAssets } from "@blast/server/modules/social/portfolio/pnl.ts";
import { readPnlLedgers } from "@blast/server/modules/social/portfolio/pnl-ledger.ts";
import { periodResults } from "@blast/server/modules/social/portfolio/pnl-period.ts";
import { readWalletHoldingsBatch } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import type { ReadCache } from "@blast/server/modules/social/read-cache.ts";

/**
 * Ours: a week's profit barely moves in five minutes, and one pass reads up to a hundred histories. While a newer one is
 * worked out the last is served for ten minutes more, so only the first reader of a process ever waits.
 */
export const WEEK_TRADERS_TTL_MS = 5 * 60_000;
export const WEEK_TRADERS_STALE_MS = 10 * 60_000;
const WEEK_MS = 7 * 86_400_000;

/** An account in profit, and the wallets that made it. */
type WeekProfit = Readonly<{ account_id: string; pnl_usd: string; wallets: readonly string[] }>;

/** Every account in profit, the most first: more than are named, as some may have stopped sharing since. */
export type WeekProfits = Readonly<{ as_of_ms: number; accounts: readonly WeekProfit[] }>;

export type WeekTradersContext = Readonly<{
  /** The primary: who shares a portfolio right now. */
  primary: ReadableDatabase;
  wallets: SocialAccountWalletLister;
  cache?: ReadCache<WeekProfits>;
  candidates: number;
  /** The kinds that count as trading. */
  kinds: readonly string[];
  nowMs: number;
  /** The signed-in account that is to see them. */
  readerId: string | null;
}>;

/**
 * $1 account ids, $2 the reader: the ones a row can show them now, without anybody either of them has blocked. $3 and $4
 * the wallets behind the figures, each beside its account: one that has left the account since takes the figure with it.
 */
const SHOWN_SQL = `${SHARES_PORTFOLIO_SQL} AND NOT EXISTS (SELECT 1 FROM social_account_blocks b
  WHERE (b.blocker_account_id, b.blocked_account_id) IN ((a.account_id, $2::uuid), ($2::uuid, a.account_id)))
  AND a.account_id NOT IN (SELECT account_id FROM (
    SELECT * FROM unnest($3::uuid[], $4::text[]) AS counted(account_id, address)
    EXCEPT SELECT account_id, address FROM (${addressesOfAccountsSql("$1::uuid[]")}) linked) gone)`;

/** The profile's 7-day result, in groups as the leaderboard reads them, without test markets. */
async function readWeekProfits(db: ReadableDatabase, { wallets: lister, candidates, kinds, nowMs }: WeekTradersContext): Promise<WeekProfits> {
  const { clockMs: toMs } = await readHomeBounds(db, nowMs);
  const accountIds = await readTraderCandidates(db, { fromMs: toMs - WEEK_MS, toMs, kinds, limit: candidates });
  const accounts: WeekProfit[] = [];
  for (let offset = 0; offset < accountIds.length; offset += LEDGER_ACCOUNTS_PER_READ) {
    const addresses = await addressesOfAccounts(lister, accountIds.slice(offset, offset + LEDGER_ACCOUNTS_PER_READ));
    const holdings = await readWalletHoldingsBatch(db, addresses);
    const ledgers = await readPnlLedgers(db, addresses, holdings, "pnl", "as-of");
    const assets = new Map((await readPnlAssets(db, [...new Set([...ledgers.values()].flatMap(pnlAssetIds))]))
      .map((asset) => [asset.launch_id ?? asset.presale_id!, asset]));
    const books = [...ledgers].map(([account_id, whole]) => {
      const { ledger, metadata } = pnlMarkets(whole, pnlAssetIds(whole).flatMap((id) => assets.get(id) ?? []));
      return { account_id, ledger, assets: metadata, wallet: holdings.get(account_id)! };
    });
    for (const [at, { total_usd }] of (await periodResults(db, books, nowMs, "1w")).entries()) {
      if (total_usd !== null && Number(total_usd) > 0) accounts.push({ account_id: books[at]!.account_id, pnl_usd: total_usd, wallets: addresses.get(books[at]!.account_id)! });
    }
  }
  accounts.sort((a, b) => Number(b.pnl_usd) - Number(a.pnl_usd) || a.account_id.localeCompare(b.account_id));
  return { as_of_ms: nowMs, accounts };
}

/** Whoever stopped sharing, took a wallet off their account or blocked the reader leaves at once: the primary is asked on every read, only the figures are kept. */
export async function readWeekTraders(db: ReadableDatabase, context: WeekTradersContext): Promise<WeekTraders> {
  const { primary, cache, kinds, readerId } = context;
  const load = () => readWeekProfits(db, context);
  const { as_of_ms, accounts } = await (cache ? cache.read(JSON.stringify(kinds), load) : load());
  const { rows } = await primary.read<{ account_id: string }>(SHOWN_SQL, [
    accounts.map(({ account_id }) => account_id), readerId,
    accounts.flatMap(({ account_id, wallets }) => wallets.map(() => account_id)), accounts.flatMap(({ wallets }) => wallets),
  ]);
  const sharing = new Set(rows.map(({ account_id }) => account_id));
  const named = accounts.filter(({ account_id }) => sharing.has(account_id)).slice(0, WEEK_TRADERS_MAX);
  const { identities, followers } = await readPeople(primary, named.map(({ account_id }) => account_id));
  return {
    window: "7d",
    as_of_ms,
    traders: named.flatMap(({ account_id, pnl_usd }) => {
      const actor = actorOf({ account_id, wallet: "" }, identities);
      return actor.type === "account" ? [{ actor, followers: followers.get(account_id) ?? 0, pnl_usd }] : [];
    }),
  };
}
