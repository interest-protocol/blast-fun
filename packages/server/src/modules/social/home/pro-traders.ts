import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { addressesOfAccountsSql } from "@blast/core/modules/social/presales/sql.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";

/**
 * Pro traders: the top `PRO_TRADERS` accounts of the public traders
 * leaderboard (`traders.ts`, ranked by profit), kept for a day. The set is
 * taken from the leaderboard's own ranked answer when it is served, so its
 * PnL work (the costliest read we run) is never repeated for Home. Each
 * process keeps its own set; until its leaderboard has been served once, Home
 * rows carry no `pro_traders`.
 *
 * The leaderboard ranks profit since launch: it has no 30-day profit, and
 * computing one would run that PnL work again.
 */
export const PRO_TRADERS = 1_000;
export const PRO_SET_FRESH_MS = 24 * 60 * 60 * 1000;

type ProSet = {
  accountIds: readonly string[];
  takenMs: number;
  /** The set's wallets, resolved once per set. */
  wallets?: Promise<ReadonlyMap<string, string>>;
};
type ProState = { set: ProSet | null };

const state = () => processSingleton<ProState>("social.home.pro-traders", () => ({ set: null }));

/** Keep the leaderboard's top accounts when the held set is missing or a day old. */
export function noteLeaderboard(rankedAccountIds: readonly string[], nowMs: number): void {
  const held = state();
  if (held.set && nowMs - held.set.takenMs < PRO_SET_FRESH_MS) return;
  held.set = { accountIds: rankedAccountIds.slice(0, PRO_TRADERS), takenMs: nowMs };
}

/** For tests: forget the held set. */
export function resetProTraders(): void {
  state().set = null;
}

const PRO_WALLETS_SQL = addressesOfAccountsSql("$1::uuid[]");
const PRO_HOLDINGS_SQL = `SELECT cb.coin_type, cb.owner FROM chain_read_v1.coin_balances cb
  WHERE cb.coin_type = ANY($1::text[]) AND cb.owner = ANY($2::text[]) AND cb.balance > 0`;
assertChainReadThroughViews(PRO_HOLDINGS_SQL);

/**
 * How many pro traders (accounts, not wallets) hold each coin: one round for
 * the page. Null while no set is held. A coin no pro holds is absent.
 */
export async function readProTraders(db: ReadableDatabase, coinTypes: readonly string[]): Promise<ReadonlyMap<string, number> | null> {
  const set = state().set;
  if (!set) return null;
  if (coinTypes.length === 0 || set.accountIds.length === 0) return new Map();
  set.wallets ??= db.read<{ account_id: string; address: string }>(PRO_WALLETS_SQL, [set.accountIds])
    .then(({ rows }) => new Map(rows.map((row) => [row.address, row.account_id])));
  // A failed wallet read is not kept: the next page tries again.
  const wallets = await set.wallets.catch((error: unknown) => { set.wallets = undefined; throw error; });
  if (wallets.size === 0) return new Map();
  const { rows } = await db.read<{ coin_type: string; owner: string }>(PRO_HOLDINGS_SQL, [[...new Set(coinTypes)], [...wallets.keys()]]);
  const holders = new Map<string, Set<string>>();
  for (const row of rows) {
    const account = wallets.get(row.owner);
    if (account === undefined) continue;
    const accounts = holders.get(row.coin_type) ?? new Set<string>();
    accounts.add(account);
    holders.set(row.coin_type, accounts);
  }
  return new Map([...holders].map(([coin, accounts]) => [coin, accounts.size]));
}
