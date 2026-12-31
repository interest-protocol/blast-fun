import { createHash } from "node:crypto";
import { sharedLoad, type ReadCache, type ReadLoad, type SharedPublicRead } from "@blast/server/modules/social/read-cache.ts";
import { socialParameter, socialSingle } from "@blast/server/modules/social/route-kit/validation.ts";
import { z } from "zod";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coinLabel } from "@blast/core/modules/social/contracts/financial-wire.ts";
import { liveOriginSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { tinyTradeSql } from "@blast/core/modules/social/read-model/trade-size.ts";

import { readWalletHoldingsBatch, walletHoldingValue, type WalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import type { SocialPnl } from "@blast/core/modules/social/contracts/pnl.ts";

import { HOME_TRADERS_DEFAULT_QUERY, HOME_TRADER_COINS, isHomeV1Window, HOME_DEFAULT_WINDOW, type HomeTradersQuery, type HomeKind, type HomeTrader, type HomeTraderCoin, type HomeTraderPortfolio, type HomeTraderHolding, hasPublicPnl, type HomeTradersPage, type HomeV1Window } from "@blast/core/modules/social/contracts/home.ts";
import { readAsOf } from "@blast/server/modules/social/items/as-of.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import { historyMarkets, historyPnl, pnlHistory, readPnlAssets, type PnlHistory } from "@blast/server/modules/social/portfolio/pnl.ts";
import { participantOf, sideAcross, sideOf } from "@blast/server/modules/social/home/aggregate.ts";
import { readPeople, type HomeReadContext } from "@blast/server/modules/social/home/coins.ts";
import { Params, ROW_ORDER, SIDES_GROUP, sidesSelect, homeSpan, readHomeBounds, rowsWithSql, selectHome, visibleKinds, type GroupedRow, type SideRow } from "@blast/server/modules/social/home/sql.ts";
import { readPnlLedgers } from "@blast/server/modules/social/portfolio/pnl-ledger.ts";
import { readSteps } from "@blast/server/modules/social/read-steps.ts";
import { noteLeaderboard, PRO_TRADERS } from "@blast/server/modules/social/home/pro-traders.ts";
import { readLiveProfitableTraders, readInfraProfitableTraders, readInfraRankedTraders, readProfitableTraders, readRankedTraders, readLiveMarketTraders, traderRankingReady, type RankedTradersPage } from "@blast/server/modules/social/home/trader-pnl.ts";
import { accountPnlRankReadFailed, boardInfraFallback, isAccountPnlRankFailure } from "@blast/server/modules/social/home/account-pnl-rank.ts";

/**
 * The traders read's context: the page's, plus the accounts' visibility (the
 * primary) and wallet lister, how many candidates it prices
 * (`BLAST_HOME_TRADER_CANDIDATES`, else `HOME_TRADER_CANDIDATES_DEFAULT`), and
 * whether it ranks from blast-infra's ranking when that is available
 * (`BLAST_HOME_TRADERS_INFRA_RANK`).
 */
export type HomeTradersContext = HomeReadContext & Readonly<{ portfolios: TraderLedger; candidates?: number; infraRank?: boolean; liveMarkets?: boolean }>;

/**
 * The leaderboard's candidates are the named public accounts that traded or
 * committed in the requested window (the kinds Home counts, tiny trades
 * left out), the most recently active first, at most this many. Every
 * candidate's portfolio is priced (wallets, holdings and PnL ledger), so the
 * cap bounds that work per window however many accounts are public: since
 * 0211 every live account is, and pricing all of them on each cache miss
 * would read thousands of ledgers.
 */
export const HOME_TRADER_CANDIDATES_DEFAULT = 100;

/** An account a trader row can show: it shares, and shares its portfolio. */
const SHOWS_TRADER = "a.portfolio_public AND a.privacy = 'public' AND a.sharing_since IS NOT NULL AND a.deleted_at IS NULL";
/** `$1` account ids: the ones a trader row can show now. */
export const SHARES_PORTFOLIO_SQL = `SELECT a.account_id::text AS account_id FROM social_accounts a WHERE a.account_id = ANY($1::uuid[]) AND ${SHOWS_TRADER}`;

/**
 * `$1`/`$2` the window `(from, to]`, `$3` the kinds, `$4` the cap. The
 * window's own activity rows (blast-infra's `(timestamp_ms DESC)` index, as
 * every Home read scans them), their wallets named by the naming rule, then
 * the accounts a trader row can show (public portfolio, sharing, a callsign).
 */
function traderCandidatesSql(): string {
  const sql = `WITH recent AS (
      SELECT act.actor, max(act.timestamp_ms) AS latest_ms
      FROM chain_read_v1.activity act
      WHERE act.timestamp_ms > $1::bigint AND act.timestamp_ms <= $2::bigint
        AND act.kind = ANY($3::text[]) AND NOT ${tinyTradeSql("act")}
      GROUP BY act.actor
    ), named AS (${namedWalletsOfSql("ARRAY(SELECT r.actor FROM recent r)")})
    SELECT a.account_id::text AS account_id
    FROM recent r
    JOIN named n ON n.address = r.actor AND n.named_from_ms <= r.latest_ms
    JOIN social_accounts a ON a.account_id = n.account_id
    JOIN social_account_identities i ON i.account_id = a.account_id
    WHERE ${SHOWS_TRADER} AND i.callsign IS NOT NULL
    GROUP BY a.account_id
    ORDER BY max(r.latest_ms) DESC, a.account_id
    LIMIT $4::int`;
  return `SELECT trader_candidates.* FROM (${sql}) AS trader_candidates`;
}
const TRADER_CANDIDATES_SQL = traderCandidatesSql();
assertChainReadThroughViews(TRADER_CANDIDATES_SQL);

/** The accounts a trader row can show that were active in the span, the latest first. */
export async function readTraderCandidates(db: ReadableDatabase, { fromMs, toMs, kinds, limit }: Readonly<{ fromMs: number; toMs: number; kinds: readonly string[]; limit: number }>): Promise<string[]> {
  const { rows } = await db.read<{ account_id: string }>(TRADER_CANDIDATES_SQL, [fromMs, toMs, [...kinds], limit]);
  return rows.map((row) => row.account_id);
}

type TraderRow = GroupedRow & Readonly<{ coins_total: number }>;
/** The accounts that share a portfolio (opted in, not private). */
const PUBLIC_PORTFOLIOS_SQL = `SELECT a.account_id::text AS account_id FROM social_accounts a
  WHERE a.account_id = ANY($1::uuid[]) AND a.portfolio_public AND a.privacy <> 'private'`;

export type TraderPortfolioRead = HomeTraderPortfolio & Readonly<{ holdings?: readonly HomeTraderHolding[] }>;
const PRIVATE: TraderPortfolioRead = Object.freeze({ public: false, value_usd: null, pnl_usd: null });

/**
 * What the profile's PnL since launch reads, for the traders section: the
 * indexed history of Blast-launched coins across all venues for every
 * linked wallet. One rule on every surface. `db` is the primary, which
 * answers who shares a portfolio right now; the indexed history itself is
 * read from the replica, with the balances it is measured against.
 */
export type TraderLedger = Readonly<{
  db: ReadableDatabase;
  wallets: SocialAccountWalletLister;
  cache?: ReadCache<ReadonlyMap<string, TraderPortfolioRead>>;
  /** The fleet-wide tier (`publicReadCache("social")`); without it each process accounts for itself. */
  shared?: SharedPublicRead;
}>;

/**
 * How many accounts one accounting pass reads at a time. The ledger read is
 * one statement per group instead of one per account, which is what the
 * leaderboard's database time was spent on; the group is bounded because a
 * group's whole bounded history (up to `COST_BASIS_ROWS_PER_WALLET` rows a
 * wallet) is in memory at once, and the next group is read only after this
 * one's rows are released.
 */
export const LEDGER_ACCOUNTS_PER_READ = 25;

/** Signed displayed cents, kept exact for ordering and shares. */
function centsOf(value: string): bigint {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const cents = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
  return negative ? -cents : cents;
}

/**
 * Only complete public P&L participates in the homepage leaderboard, and only
 * for a trader who has traded: a $0 PnL with no coin held is left out.
 */
export function rankTraders(traders: readonly HomeTrader[]): readonly HomeTrader[] {
  const traded = (trader: HomeTrader) => centsOf(trader.portfolio.pnl_usd!) !== 0n || Boolean(trader.holdings?.length);
  const ranked = traders.filter((trader) => hasPublicPnl(trader) && traded(trader)).sort((a, b) => {
    const delta = centsOf(b.portfolio.pnl_usd!) - centsOf(a.portfolio.pnl_usd!);
    return delta < 0n ? -1 : delta > 0n ? 1 : a.key.localeCompare(b.key);
  });
  let rank = 1;
  return ranked.map((trader, index) => {
    if (index > 0 && centsOf(trader.portfolio.pnl_usd!) !== centsOf(ranked[index - 1]!.portfolio.pnl_usd!)) rank = index + 1;
    return { ...trader, rank };
  });
}

/** Wallet balances and asset P&L come from the same reads used by profiles. */
export function traderHoldingsOf(wallet: WalletHoldings, pnl: SocialPnl, nowMs: number): readonly HomeTraderHolding[] | undefined {
  const holdings = wallet.holdings.filter((holding) => (holding.presale_id !== null || holding.launch_id !== undefined) && BigInt(holding.balance) > 0n);
  if (wallet.sync.status !== "ready" || holdings.some((holding) => holding.decimals === null)) return undefined;
  const total = sumUsd(holdings.map((holding) => walletHoldingValue(holding, nowMs)));
  const pnlByCoin = new Map(pnl.assets.map((asset) => [asset.coin_type, asset.unrealized_usd]));
  return holdings.map((holding) => {
    const value = walletHoldingValue(holding, nowMs);
    return { coin_type: holding.coin_type, presale_id: holding.presale_id, ...(holding.launch_id ? { launch_id: holding.launch_id } : {}), symbol: holding.symbol, icon_url: holding.icon_url, ...(holding.verified_team === true ? { verified_team: true } : {}), ...(holding.post_quantum ? { post_quantum: holding.post_quantum } : {}), decimals: holding.decimals!,
      balance: holding.balance, value_usd: value,
      share_bps: value !== null && total !== null && centsOf(total) > 0n ? Number(centsOf(value) * 10_000n / centsOf(total)) : null,
      pnl_usd: pnlByCoin.get(holding.coin_type) ?? null };
  }).sort((a, b) => {
    if (a.value_usd === null || b.value_usd === null) return a.value_usd === b.value_usd ? (a.launch_id ?? a.presale_id!).localeCompare(b.launch_id ?? b.presale_id!) : a.value_usd === null ? 1 : -1;
    const delta = centsOf(b.value_usd) - centsOf(a.value_usd);
    return delta < 0n ? -1 : delta > 0n ? 1 : (a.launch_id ?? a.presale_id!).localeCompare(b.launch_id ?? b.presale_id!);
  });
}

/** Added displayed cents, exact; null once any part is unknown. */
function sumUsd(values: readonly (string | null)[]): string | null {
  let cents = 0n;
  for (const value of values) {
    if (value === null) return null;
    const negative = value.startsWith("-");
    const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
    const part = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
    cents += negative ? -part : part;
  }
  const magnitude = cents < 0n ? -cents : cents;
  return `${cents < 0n ? "-" : ""}${magnitude / 100n}.${(magnitude % 100n).toString().padStart(2, "0")}`;
}

/**
 * One account's portfolio: the value of its sale coins held now at fresh
 * prices (null where any is stale or unpriced), and the profile's PnL since launch
 * total, realised plus unrealised by the one cost-basis rule, null
 * where the profile says unknown.
 */
export function traderPortfolioOf(wallet: WalletHoldings, pnl: SocialPnl, nowMs: number): HomeTraderPortfolio {
  const value = sumUsd(wallet.holdings.filter((holding) => (holding.presale_id !== null || holding.launch_id !== undefined)).map((holding) => walletHoldingValue(holding, nowMs)));
  return { public: true, value_usd: value, pnl_usd: pnl.totals.total_usd };
}

/**
 * The portfolios of the accounts that share them (the others read private):
 * each account's wallets by kind, its indexed ledger and its holdings (the
 * profile's own reads), the named sales' identities in one statement, and
 * the profile's accounting (`lifetimePnl`) per account.
 */
export async function readTraderPortfolios(db: ReadableDatabase, ledger: TraderLedger, accountIds: readonly string[], nowMs: number): Promise<ReadonlyMap<string, TraderPortfolioRead>> {
  const answer = new Map<string, TraderPortfolioRead>(accountIds.map((id) => [id, PRIVATE]));
  if (accountIds.length === 0) return answer;
  const shared = (await ledger.db.read<{ account_id: string }>(PUBLIC_PORTFOLIOS_SQL, [[...new Set(accountIds)]])).rows.map((row) => row.account_id);
  if (shared.length === 0) return answer;
  // The set is the window's candidates (at most `HOME_TRADER_CANDIDATES_DEFAULT`, the most recently active), so it
  // changes with trading, not with every signup, and one miss prices that many accounts at most.
  const key = createHash("sha256").update(JSON.stringify([...shared].sort())).digest("hex");
  // Visibility is checked on the primary on EVERY request, before cache reuse.
  // Only financial calculations are reused; identities/ranks are read afresh.
  // The accounting itself is the same for everyone, so the fleet shares one
  // pass of it (`sharedLoad`) and each process keeps that answer for its own TTL.
  const entries = sharedLoad(ledger.shared, `home.traders.portfolios:v3:${key}`,
    async () => [...await calculateTraderPortfolios(db, ledger, shared, nowMs)]);
  const load: ReadLoad<ReadonlyMap<string, TraderPortfolioRead>> = async (readAt) => new Map(await entries(readAt));
  const values = ledger.cache ? await ledger.cache.read(key, load) : await load(() => {});
  for (const id of shared) answer.set(id, values.get(id)!);
  return answer;
}

async function calculateTraderPortfolios(db: ReadableDatabase, ledger: TraderLedger, shared: readonly string[], nowMs: number): Promise<ReadonlyMap<string, TraderPortfolioRead>> {
  const answer = new Map<string, TraderPortfolioRead>();
  // Each read covers a group of ledgers, and the group's historical rows are
  // released before the next group is read: only the computed figures are kept.
  for (let offset = 0; offset < shared.length; offset += LEDGER_ACCOUNTS_PER_READ) {
    const priced = await priceTraderAccounts(db, ledger.wallets, shared.slice(offset, offset + LEDGER_ACCOUNTS_PER_READ), nowMs);
    for (const [id, account] of priced) answer.set(id, account.portfolio);
  }
  return answer;
}

/** One account priced by the profile's rule: its wallets, its history, its holdings and the figures. */
export type PricedTraderAccount = Readonly<{
  wallets: readonly string[];
  history: PnlHistory;
  holdings: WalletHoldings;
  pnl: SocialPnl;
  livePnl: SocialPnl;
  portfolio: TraderPortfolioRead;
}>;

/** Each account's linked wallets. */
export async function addressesOfAccounts(lister: SocialAccountWalletLister, accountIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
  const listed = await lister.walletsForAccounts?.(accountIds);
  return new Map(await Promise.all(accountIds.map(async (id) =>
    [id, (listed?.get(id) ?? await lister.wallets(id)).map(({ address }) => address)] as const)));
}

/**
 * The profile's accounting (`lifetimePnl`) for a group of accounts: each account's wallets by kind,
 * its indexed ledger and its holdings (the profile's own reads), and the named sales' identities in
 * one statement. `rowsPerWallet` raises the ledger's in-memory bound for a background read of one
 * long history (`readPnlLedgers`). With `known`, the histories the caller kept for these addresses, no ledger is read.
 */
export async function priceTraderAccounts(db: ReadableDatabase, lister: SocialAccountWalletLister, accountIds: readonly string[], nowMs: number,
  { rowsPerWallet, known }: Readonly<{
    rowsPerWallet?: number;
    known?: (account: string, addresses: readonly string[], holdings: WalletHoldings) => PnlHistory;
  }> = {}): Promise<ReadonlyMap<string, PricedTraderAccount>> {
  const answer = new Map<string, PricedTraderAccount>();
  if (accountIds.length === 0) return answer;
  const addresses = await addressesOfAccounts(lister, accountIds);
  // Each account's wallet checkpoint bounds both activity and receipts on the replica. The receipts trail it by a few
  // blocks, so a wallet proven unchanged since is read at the receipts' block, as its own profile is.
  const holdings = await readWalletHoldingsBatch(db, addresses);
  const histories = known
    ? new Map([...holdings].map(([id, wallet]) => [id, known(id, addresses.get(id)!, wallet)]))
    : new Map([...await readPnlLedgers(db, addresses, holdings, "pnl", "as-of", rowsPerWallet)].map(([id, ledger]) => [id, pnlHistory(ledger)]));
  const assets = await readPnlAssets(db, [...new Set([...histories.values()].flatMap((history) => history.assetIds))]);
  const assetsByLaunch = new Map(assets.map((asset) => [asset.launch_id ?? asset.presale_id, asset]));
  for (const [id, history] of histories) {
    const ownAssets = history.assetIds.flatMap((assetId) => {
      const asset = assetsByLaunch.get(assetId);
      return asset ? [asset] : [];
    });
    const wallet = holdings.get(id)!;
    const pnl = historyPnl(history, wallet, ownAssets, nowMs);
    const live = historyMarkets(history, ownAssets);
    const livePnl = live.history === history ? pnl : historyPnl(live.history, wallet, live.metadata, nowMs);
    answer.set(id, { wallets: addresses.get(id)!, history, holdings: wallet, pnl, livePnl,
      portfolio: { ...traderPortfolioOf(wallet, pnl, nowMs), holdings: traderHoldingsOf(wallet, pnl, nowMs) } });
  }
  return answer;
}

type ReadStep = ReturnType<typeof readSteps>;

/** Where a ranked board reads its page and its accounts in profit. */
type RankingReads = Readonly<{
  page: (db: ReadableDatabase, query: HomeTradersQuery) => Promise<RankedTradersPage>;
  profitable: (db: ReadableDatabase, limit: number, nowMs: number) => Promise<readonly string[]>;
}>;
const STORED_RANKING: RankingReads = { page: readRankedTraders, profitable: readProfitableTraders };
const INFRA_RANKING: RankingReads = { page: readInfraRankedTraders, profitable: readInfraProTraders };

/**
 * The pro traders of a board served from blast-infra's ranking. This read comes after the page's, so it
 * falls back on its own: a failure takes the board off the ranking too, and the stored ranking's accounts
 * in profit are used once that ranking is ready (none before, which leaves the held set as it is).
 */
export async function readInfraProTraders(db: ReadableDatabase, limit: number, nowMs: number): Promise<readonly string[]> {
  try {
    return await readInfraProfitableTraders(db, limit);
  } catch (error) {
    if (!isAccountPnlRankFailure(error)) throw error;
    accountPnlRankReadFailed(error, nowMs);
    return (await traderRankingReady(db, nowMs)) ? readProfitableTraders(db, limit) : [];
  }
}

/** A page of an all-time ranking (stored, or blast-infra's), each row with its fresh identity and the figure's time. */
async function selectRankedTraders(reads: RankingReads, ranked: RankedTradersPage, window: HomeV1Window, context: HomeTradersContext, query: HomeTradersQuery, step: ReadStep): Promise<TradersSelection> {
  // Home's pro traders are this ranking's accounts in profit (`pro-traders.ts`): offered from the
  // board's default view only, and read only when the day's set is due.
  if (window === HOME_DEFAULT_WINDOW && query.page === 1 && !query.search) {
    void noteLeaderboard(() => (context.liveMarkets ? readLiveProfitableTraders : reads.profitable)(context.portfolios.db, PRO_TRADERS, context.nowMs), context.nowMs);
  }
  const ids = ranked.rows.map((row) => row.account_id);
  const people = ids.length ? await step("people", () => readPeople(context.portfolios.db, ids)) : { identities: new Map(), followers: new Map() };
  const accountByKey = new Map<string, string>();
  const selected = ranked.rows.flatMap((row): HomeTrader[] => {
    const base = participantOf({ grouped: { sale: "", who: `c:${row.account_id}`, account_id: row.account_id, wallet: "", events_total: "0", latest_ms: "0", latest_kind: "trade_buy" }, sides: [], ...people });
    // Listed rows have a callsign (`LISTABLE_ACCOUNT_SQL`); one removed since the ranking was read is left out.
    if (base.actor.type !== "account") return [];
    accountByKey.set(base.key, row.account_id);
    return [{ ...base, rank: row.rank, holdings_public: true, performance_public: true,
      holdings: row.holdings, holdings_total: row.holdings_total, ...(row.computed_ms !== null && { pnl_as_of_ms: row.computed_ms }),
      portfolio: { public: true, value_usd: row.value_usd, pnl_usd: row.pnl_usd }, coins: [], coins_total: 0 }];
  });
  return { selected, accountByKey, page: ranked.page, total: ranked.total, global_total: ranked.global_total };
}

/**
 * The live read, served only until the stored ranking has figures: the window's recently active
 * accounts (at most `context.candidates`), priced per request, those without a complete figure left out.
 */
async function selectLiveTraders(db: ReadableDatabase, window: HomeV1Window, span: ReturnType<typeof homeSpan>, context: HomeTradersContext, query: HomeTradersQuery, step: ReadStep): Promise<TradersSelection> {
  // The replica's candidates; the primary still decides who shares a portfolio right now (`readTraderPortfolios`).
  const accountIds = await step("accounts", () => readTraderCandidates(db,
    { ...span, kinds: visibleKinds(context.hiddenKinds), limit: context.candidates ?? HOME_TRADER_CANDIDATES_DEFAULT }));
  const [people, portfolios] = await Promise.all([
    step("people", () => readPeople(context.portfolios.db, accountIds)),
    step("portfolios", () => readTraderPortfolios(db, context.portfolios, accountIds, context.nowMs)),
  ]);
  const accountByKey = new Map<string, string>();
  const candidates: HomeTrader[] = accountIds.flatMap((id) => {
    const base = participantOf({ grouped: { sale: "", who: `c:${id}`, account_id: id, wallet: "", events_total: "0", latest_ms: "0", latest_kind: "trade_buy" }, sides: [], ...people });
    if (base.actor.type !== "account") return [];
    accountByKey.set(base.key, id);
    const portfolio = portfolios.get(id) ?? PRIVATE;
    return [{ ...base, holdings_public: portfolio.public, performance_public: portfolio.public,
      holdings: portfolio.public ? portfolio.holdings?.slice(0, 10) : undefined,
      holdings_total: portfolio.public ? portfolio.holdings?.length : undefined,
      portfolio: { public: portfolio.public, value_usd: portfolio.value_usd, pnl_usd: portfolio.pnl_usd }, coins: [], coins_total: 0 }];
  });
  const ranked = rankTraders(candidates);
  // Only the default window seeds Home's pro traders: the set is kept for a day, and a quiet 1h window would shrink it for all of Home.
  if (window === HOME_DEFAULT_WINDOW) {
    void noteLeaderboard(ranked.filter((trader) => centsOf(trader.portfolio.pnl_usd!) > 0n).map((trader) => accountByKey.get(trader.key)!), context.nowMs);
  }
  let matches = ranked;
  if (query.search) {
    const term = query.search.toLowerCase();
    const handle = term.replace(/^@/, "");
    // The published identity only. Never a linked wallet: wallet links are private, and a
    // substring match would spell an account's address out a character at a time.
    matches = ranked.filter((trader) => trader.actor.type === "account" && (
      trader.actor.display_name?.toLowerCase().includes(term) || trader.actor.callsign.toLowerCase().includes(handle) ||
      trader.actor.x_handle?.toLowerCase().includes(handle)
    ));
  }
  const total = matches.length;
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / query.limit)));
  return { selected: matches.slice((page - 1) * query.limit, page * query.limit), accountByKey, page, total, global_total: ranked.length };
}

/** The `who` key `home_who` gives an account's rows. */
function accountWho(accountId: string): string {
  return `a:${accountId}`;
}

type CoinRow = Readonly<{ presale_id: string; coin_type: string; symbol: string; icon_url: string | null; decimals: number }>;

const KINDS: readonly HomeKind[] = ["trade_buy", "trade_sell", "presale_commit", "presale_claim"];

/** The trader's coins from its side rows: one per sale, the directions kept apart, newest first; a coin with only tiny trades is left out. */
export function traderCoinsOf(sides: readonly SideRow[], facts: ReadonlyMap<string, CoinRow>): readonly HomeTraderCoin[] {
  const bySale = new Map<string, SideRow[]>();
  for (const row of sides) bySale.set(row.sale, [...(bySale.get(row.sale) ?? []), row]);
  return [...bySale]
    .flatMap(([sale, rows]) => {
      const coin = facts.get(sale);
      const counted = rows.filter((row) => Number(row.n) > 0);
      if (!coin || counted.length === 0) return [];
      const kind = (name: HomeKind) => sideOf(rows.filter((row) => row.kind === name));
      return [{
        presale_id: sale,
        symbol: coinLabel({ coinType: coin.coin_type, symbol: coin.symbol, name: null }).symbol,
        icon_url: coin.icon_url || null,
        decimals: coin.decimals,
        buys: kind("trade_buy"),
        sells: kind("trade_sell"),
        commits: kind("presale_commit"),
        claims: kind("presale_claim"),
        latest_ms: Math.max(...counted.map((row) => Number(row.latest_ms))),
      }];
    })
    .sort((a, b) => b.latest_ms - a.latest_ms || (a.presale_id < b.presale_id ? -1 : 1));
}

/** Validated server pagination and literal, case-insensitive search of the published identity. */
export function parseTradersQuery(params: URLSearchParams): HomeTradersQuery & { window: HomeV1Window } {
  for (const key of ["window", "search", "page", "limit"]) {
    socialSingle(params, key);
  }
  const window = params.get("window") ?? HOME_DEFAULT_WINDOW;
  const search = (params.get("search") ?? "").trim();
  const page = params.get("page") ?? "1";
  const limit = params.get("limit") ?? String(HOME_TRADERS_DEFAULT_QUERY.limit);
  if (!isHomeV1Window(window)) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "window" } });
  socialParameter(z.string().max(128), search, "search");
  socialParameter(z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int()), page, "page");
  socialParameter(z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().max(50)), limit, "limit");
  return { window, search, page: Number(page), limit: Number(limit) };
}

/** The page's traders before their window details, with the counts the page reports. */
type TradersSelection = Readonly<{ selected: readonly HomeTrader[]; accountByKey: ReadonlyMap<string, string>; page: number; total: number; global_total: number }>;

/** Which ranking serves the board: blast-infra's, the stored one, or (until that has figures) the live read. */
type TradersSource = "infra" | "stored" | "live";

/**
 * blast-infra's ranking when the switch is on (`BLAST_HOME_TRADERS_INFRA_RANK`) and it covers the board
 * (`boardInfraFallback`); else the stored ranking once it has its first figures (`traderRankingReady`); else live.
 * With the switch off this is exactly the stored-or-live choice, and blast-infra's views are never read.
 */
async function tradersSource(context: HomeTradersContext, step: ReadStep): Promise<TradersSource> {
  // Other rankings can contain test trades. Never fall back to them for a scoped read.
  if (context.liveMarkets) return "stored";
  if (context.infraRank === true && (await step("source", () => boardInfraFallback(context.portfolios.db, context.nowMs))) === null) return "infra";
  return ownSource(context, step);
}

/** The web's own ranking: stored, or live until that is ready. */
async function ownSource(context: HomeTradersContext, step: ReadStep): Promise<"stored" | "live"> {
  return (await step("stored", () => traderRankingReady(context.portfolios.db, context.nowMs))) ? "stored" : "live";
}

/**
 * A page of blast-infra's ranking. Any failure to read it (`isAccountPnlRankFailure`) is null: the web's
 * own ranking serves this request, and the board stays there until the next probe.
 */
async function readInfraPage(context: HomeTradersContext, query: HomeTradersQuery, step: ReadStep): Promise<RankedTradersPage | null> {
  try {
    return await step("ranking", () => INFRA_RANKING.page(context.portfolios.db, query));
  } catch (error) {
    if (!isAccountPnlRankFailure(error)) throw error;
    accountPnlRankReadFailed(error, context.nowMs);
    return null;
  }
}

/** The page from its source. Only reading blast-infra's ranking falls back; a later read's error is the request's, from any source. */
async function selectTraders(source: TradersSource, db: ReadableDatabase, window: HomeV1Window, span: ReturnType<typeof homeSpan>, context: HomeTradersContext, query: HomeTradersQuery, step: ReadStep): Promise<TradersSelection> {
  if (source === "infra") {
    const ranked = await readInfraPage(context, query, step);
    if (ranked) return selectRankedTraders(INFRA_RANKING, ranked, window, context, query, step);
  }
  const own = source === "infra" ? await ownSource(context, step) : source;
  if (own === "live") return selectLiveTraders(db, window, span, context, query, step);
  const page = context.liveMarkets ? readLiveMarketTraders : STORED_RANKING.page;
  return selectRankedTraders(STORED_RANKING, await step("ranking", () => page(context.portfolios.db, query)), window, context, query, step);
}

/**
 * The leaderboard: every listed account's all-time PnL, ranked (`trader-pnl.ts`). Which window
 * is asked for only scopes each row's activity details (its coins and sides); the ranking is
 * all-time for every window, as the board says ("PnL · Since launch"). Behind
 * `BLAST_HOME_TRADERS_INFRA_RANK` the ranking is blast-infra's while it is available; otherwise the
 * stored ranking serves, and until that has its first figures (a fresh deploy), the window's live
 * read below.
 */
export async function readHomeTraders(db: ReadableDatabase, window: HomeV1Window, context: HomeTradersContext, query: HomeTradersQuery = HOME_TRADERS_DEFAULT_QUERY): Promise<HomeTradersPage> {
  const step = readSteps("home_traders", { window });
  const [bounds, asOf, source] = await Promise.all([
    step("bounds", () => readHomeBounds(db, context.nowMs)),
    step("as_of", () => readAsOf(db)),
    tradersSource(context, step),
  ]);
  if (!asOf) throw new SocialRouteError("service_unavailable");
  const span = homeSpan(window, bounds);
  const selection = await selectTraders(source, db, window, span, context, query, step);
  const { selected, accountByKey, page, total, global_total } = selection;
  const metadata = { ...query, page, total, global_total, window, clock_ms: bounds.clockMs, as_of: asOf };
  if (selected.length === 0) return { ...metadata, traders: [] };

  const request = { span, bounds, kinds: visibleKinds(context.hiddenKinds), sales: { kind: "all" } as const, actors: { kind: "everyone" } as const };
  const liveSales = context.liveMarkets
    ? `AND ${liveOriginSql("w.sale_coin", "w.sale_quote")}` : "";
  const selectedIds = selected.map((trader) => accountByKey.get(trader.key)!);
  const grouped = new Params();
  const groupedIds = grouped.add(selectedIds);
  const groupedText = selectHome(rowsWithSql(request, grouped), `SELECT '' AS sale, w.who, w.account_id::text AS account_id, min(w.actor) AS wallet, count(*)::text AS events_total,
      max(w.timestamp_ms)::text AS latest_ms, (array_agg(w.kind ORDER BY ${ROW_ORDER("w")}))[1] AS latest_kind,
      count(DISTINCT w.sale)::int AS coins_total
    FROM home_who w WHERE w.account_id = ANY(${groupedIds}::uuid[]) ${liveSales}
    GROUP BY w.who, w.account_id`);
  assertChainReadThroughViews(groupedText);
  // An account's rows are keyed `a:<account_id>` (`home_who`), so its sides need not wait for its activity.
  const sides = new Params();
  const whos = sides.add(selectedIds.map(accountWho));
  const sidesText = selectHome(rowsWithSql({ ...request, keepTiny: true }, sides), `${sidesSelect()} WHERE w.who = ANY(${whos}::text[]) ${liveSales} ${SIDES_GROUP}`);
  assertChainReadThroughViews(sidesText);
  const [activity, sideRows] = await Promise.all([
    step("activity", () => db.read<TraderRow>(groupedText, grouped.values)).then((result) => result.rows),
    step("sides", () => db.read<SideRow>(sidesText, sides.values)).then((result) => result.rows),
  ]);
  const activityByAccount = new Map(activity.map((row) => [row.account_id, row]));
  const sidesByWho = new Map<string, SideRow[]>();
  for (const side of sideRows) {
    const rows = sidesByWho.get(side.who);
    if (rows) rows.push(side);
    else sidesByWho.set(side.who, [side]);
  }
  // Only a counted side lists a coin (`traderCoinsOf`), so tiny-only sales need no lookup.
  const saleIds = [...new Set(sideRows.filter((row) => Number(row.n) > 0).map((row) => row.sale))];
  const coins = saleIds.length === 0 ? [] : (await step("coins", () => db.read<CoinRow>(
    `SELECT p.presale_id, p.sale_token AS coin_type, p.sale_symbol AS symbol, p.sale_icon_url AS icon_url, p.sale_decimals::int AS decimals FROM ${SHOWN_PRESALES} p WHERE p.presale_id = ANY($1::text[])`,
    [saleIds],
  ))).rows;
  const facts = new Map(coins.map((row) => [row.presale_id, row]));
  const list = selected.map((trader) => {
    const grouped = activityByAccount.get(accountByKey.get(trader.key)!);
    const mine = sidesByWho.get(accountWho(accountByKey.get(trader.key)!)) ?? [];
    const across = (kind: HomeKind) => sideAcross(mine.filter((side) => side.kind === kind));
    const [buys, sells, commits, claims] = KINDS.map(across);
    return { ...trader, ...(grouped ? { latest_ms: Number(grouped.latest_ms), latest_kind: grouped.latest_kind as HomeKind, events_total: Number(grouped.events_total), coins_total: grouped.coins_total } : {}), buys: buys!, sells: sells!, commits: commits!, claims: claims!,
      coins: traderCoinsOf(mine, facts).slice(0, HOME_TRADER_COINS) };
  });
  return { ...metadata, traders: list };
}
