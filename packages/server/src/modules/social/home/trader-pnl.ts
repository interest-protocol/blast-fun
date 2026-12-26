import { createHash } from "node:crypto";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialPnl } from "@blast/core/modules/social/contracts/pnl.ts";
import type { HomeTraderHolding } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeTraderResults } from "@blast/core/modules/social/contracts/trader-results.ts";
import { COST_BASIS_ROWS_PER_WALLET } from "@blast/core/modules/social/portfolio/cost-book.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import { LEDGER_ACCOUNTS_PER_READ, priceTraderAccounts, traderHoldingsOf, traderPortfolioOf, type PricedTraderAccount } from "@blast/server/modules/social/home/traders.ts";
import { namedResults, resultCoins, traderResults, type StoredTraderResults } from "@blast/server/modules/social/home/trader-results.ts";
import { createTraderHistories } from "@blast/server/modules/social/home/trader-histories.ts";
import { countedTotal, readPnlAssets, unknownReasons } from "@blast/server/modules/social/portfolio/pnl.ts";

/**
 * The PnL leaderboard's stored ranking (0215 `social_trader_pnl`): every live account's last
 * complete all-time PnL (Jose, 2026-12-18: "Make it an all-time leaderboard for every account …
 * Never drop someone").
 *
 * The figure is the profile's (`lifetimePnl`: realized plus unrealized across every linked
 * wallet, Blast launch coins on every venue). It can be unknown at any instant (a wallet still
 * syncing, a price older than its bound, a history longer than one read takes), and ranking only
 * the figures known right now made the board flap between reads. So a background refresher keeps
 * each account's last complete figure, and the route ranks the stored figures: an account whose
 * figure cannot be computed right now keeps its last one, served with the time it was computed.
 *
 * The refresher runs in one API process at a time (`trader-pnl-publisher.ts`, a Redis lease).
 * Each tick prices accounts within a time budget, in groups of `LEDGER_ACCOUNTS_PER_READ`. Accounts
 * with Blast activity since the last tick come first, then accounts with no row yet, then accounts
 * whose wallets changed since their figure, then every other row, the longest unattempted first.
 * It takes groups alternately from:
 * - the accounts whose history has to be read: every trade the wallets ever made;
 * - the accounts whose history is known (`trader-histories.ts`): only balances and prices are read, so
 *   unrealized PnL that moves with prices alone is refreshed within one full pass.
 *
 * Interim: blast-infra is the source of rankings. When it publishes the all-time ranking, the
 * route reads that and this table and refresher go.
 */

export const TRADER_PNL_TICK_MS = 30_000;
/** A tick prices groups until this much time has passed, then stops for the next tick. */
export const TRADER_PNL_TICK_BUDGET_MS = 20_000;
/**
 * A history over the request bound (`COST_BASIS_ROWS_PER_WALLET`) is read alone with this bound
 * instead: the heaviest traders are the ones near the top, so they are ranked on their whole
 * history, not left out. One history this long is held in memory at a time, and only while the
 * tick's budget lasts; a history longer still is reported (`over_limit`) and keeps its last figure.
 */
export const TRADER_PNL_LONG_HISTORY_ROWS = 100_000;
/** A row still due after an attempt without a complete figure waits this long before the next (so it cannot hold the priority queue). */
export const TRADER_PNL_RETRY_MS = 2 * 60_000;
/**
 * A figure whose history is known gets its new price this often. Ours: a full pass took about this long when it read
 * every history (2026-12-23), so the balances read and the rows written stay what they were.
 */
export const TRADER_PNL_PRICE_MS = 3 * 60_000;
/**
 * At most this many histories a tick are read for no news: the hourly read, a retry, or the first read after a
 * restart, which this spreads over about ten minutes. An account that just traded or joined is never held back.
 */
export const TRADER_PNL_QUIET_READS = 100;
/** The first tick of a process looks back this far for recent activity. */
const FIRST_ACTIVITY_LOOKBACK_MS = 10 * 60_000;
/**
 * Each tick's activity scan reaches this far behind the previous one's start, for trades indexed
 * late: an account stays recent (priced every tick) this long after its last trade.
 */
const ACTIVITY_LAG_MS = 3 * 60_000;
/** An account whose history is longer even than the long bound is tried again at most this often. */
export const TRADER_PNL_OVER_LIMIT_RETRY_MS = 60 * 60_000;

export type TraderPnlState = "ranked" | "pending" | "no_history";

/** Who can be listed: live (0171 closes an account by making it private), with a callsign to name it. */
export const LISTABLE_ACCOUNT_SQL = `a.deleted_at IS NULL AND a.privacy <> 'private' AND i.callsign IS NOT NULL`;

/**
 * Every listable account, its stored row's state, and the digest of its wallets now (the owners
 * view, one scan for all accounts; `walletsDigest` over the same set, sorted bytewise).
 */
const LISTABLE_SQL = `SELECT a.account_id::text AS account_id, t.state, t.wallets_digest, t.attempted_ms::text AS attempted_ms,
    coalesce(w.digest, md5('')) AS current_digest
  FROM social_accounts a
  JOIN social_account_identities i ON i.account_id = a.account_id
  LEFT JOIN social_trader_pnl t ON t.account_id = a.account_id
  LEFT JOIN (
    SELECT o.account_id, md5(string_agg(DISTINCT o.address COLLATE "C", ',' ORDER BY o.address COLLATE "C")) AS digest
    FROM social_wallet_owners o GROUP BY o.account_id
  ) w ON w.account_id = a.account_id
  WHERE ${LISTABLE_ACCOUNT_SQL}`;

/** An account with no Blast history is priced again this often (activity or a wallet change prices it sooner). */
export const TRADER_PNL_NO_HISTORY_RECHECK_MS = 6 * 60 * 60_000;

/** `$1` the earliest activity time: the accounts whose wallets acted since. */
const ACTIVE_SQL = `SELECT DISTINCT o.account_id::text AS account_id
  FROM (SELECT DISTINCT act.actor FROM chain_read_v1.activity act WHERE act.timestamp_ms > $1::bigint) recent
  JOIN social_wallet_owners o ON o.address = recent.actor`;
assertChainReadThroughViews(ACTIVE_SQL);

export type ListableRow = Readonly<{ account_id: string; state: TraderPnlState | null; wallets_digest: string | null; attempted_ms: string | null; current_digest: string }>;

export type TraderPnlDependencies = Readonly<{
  /** The replica: chain reads and the wallets' holdings and ledgers. */
  replica: () => ReadableDatabase;
  /** The primary: who is listable and the stored rows. */
  primary: () => ReadableDatabase;
  write: <Result>(run: (tx: ModuleTransaction<"social">) => Promise<Result>) => Promise<Result>;
  wallets: SocialAccountWalletLister;
  now: () => number;
  /** Per-wallet row bounds (tests lower them): a group read's, and a long history's read alone. */
  rows?: Readonly<{ group: number; long: number }>;
}>;

/** What one tick counts as it goes. */
type TickCounts = {
  /** Accounts priced in a group. */
  priced: number;
  ranked: number;
  /** Complete figures this tick (ranked or no history) over accounts priced: the null rate is 1 − this. */
  complete: number;
  kept: number;
  pending: number;
  /** Accounts read alone with the long bound. */
  long_histories: number;
  /** Live figures whose lists do not add up to them: those traders' rows open to nothing. */
  unmatched_results: number;
  /** Accounts whose history was read this tick: the costly part. */
  history_reads: number;
  /** Accounts whose read failed (a statement timeout, the chain read unavailable): attempted, so the queue moves past them. */
  failed: number;
  /** Why a figure could not be made: a wallet is not synced, or the history does not add up. */
  unknown_sync: number;
  unknown_history: number;
  /** The same for a history that adds up (`unknownReasons`). An account with several reasons counts under each. */
  unknown_price: number;
  unknown_opening: number;
  unknown_claim: number;
  unknown_movement: number;
  unknown_trade: number;
};

export type TraderPnlTick = Readonly<TickCounts & {
  /** Accounts and coins whose history is in memory after this tick. */
  histories_kept: number;
  histories_coins: number;
  /** Accounts whose history is longer even than `TRADER_PNL_LONG_HISTORY_ROWS`: kept at their last figure, or unlisted. */
  over_limit: readonly string[];
  /** Rows still due when the tick ended: its budget ran out, or their first read waits for a later tick. */
  stale_left: number;
  elapsed_ms: number;
}>;

/** Sorted addresses' digest: a row computed over other wallets than the account's now is stale. */
export function walletsDigest(addresses: readonly string[]): string {
  return createHash("md5").update([...new Set(addresses)].sort().join(",")).digest("hex");
}

/** Whether a priced account has Blast launch history: its rows name a launch asset or it holds a launch coin. */
function hasHistory(account: PricedTraderAccount): boolean {
  return account.history.assetIds.length > 0 || Boolean(account.portfolio.holdings?.length);
}

/** The holdings as served (`HomeTraderHolding`), the ten largest, stored with the figure. */
function storedHoldings(account: PricedTraderAccount): readonly HomeTraderHolding[] {
  return (account.portfolio.holdings ?? []).slice(0, 10);
}

const NO_FIGURE = "{}";

/** Update both scopes in the same write. An incomplete read keeps its own last figure.
 * An empty object clears a former ranking when no live launch remains. */
function liveSnapshot(account: PricedTraderAccount | undefined, now: number) {
  if (!account || account.livePnl.totals.total_usd === null) return [null, null, null];
  if (!account.livePnl.assets.length) return [NO_FIGURE, "[]", null];
  const { livePnl } = account;
  const types = new Set(livePnl.assets.map(asset => asset.coin_type));
  const wallet = { ...account.holdings, holdings: account.holdings.holdings.filter(item => types.has(item.coin_type)) };
  const portfolio = account.pnl === livePnl ? account.portfolio : {
    ...traderPortfolioOf(wallet, livePnl, now), holdings: traderHoldingsOf(wallet, livePnl, now),
  };
  const results = portfolio.holdings ? traderResults(account, portfolio.holdings, now) : null;
  // Rank on a small record. Only the returned page reads the potentially large icons.
  return [JSON.stringify({ pnl_usd: livePnl.totals.total_usd, computed_ms: now, value_usd: portfolio.value_usd,
    holdings_total: portfolio.holdings?.length ?? 0 }), JSON.stringify(portfolio.holdings?.slice(0, 10) ?? []),
    results && JSON.stringify(results)];
}

const UPSERT_COMPLETE = `INSERT INTO social_trader_pnl AS t
    (account_id, state, pnl_usd, value_usd, holdings, holdings_total, wallets_digest, computed_ms, attempted_ms, live_markets, live_holdings, live_results)
  VALUES ($1::uuid, $2, $3::numeric, $4::numeric, $5::jsonb, $6::int, $7, $8::bigint, $8::bigint, $9::jsonb, $10::jsonb, $11::jsonb)
  ON CONFLICT (account_id) DO UPDATE SET live_holdings = coalesce(EXCLUDED.live_holdings, t.live_holdings), live_results = coalesce(EXCLUDED.live_results, t.live_results),
    live_markets = coalesce(EXCLUDED.live_markets, t.live_markets), state = EXCLUDED.state, pnl_usd = EXCLUDED.pnl_usd, value_usd = EXCLUDED.value_usd,
    holdings = EXCLUDED.holdings, holdings_total = EXCLUDED.holdings_total, wallets_digest = EXCLUDED.wallets_digest,
    computed_ms = EXCLUDED.computed_ms, attempted_ms = EXCLUDED.attempted_ms
  WHERE t.attempted_ms <= EXCLUDED.attempted_ms
  RETURNING t.state`;

/** A total found unknowable keeps its last figure this long. Ours: a trade the indexer has yet to work out takes minutes. */
export const TRADER_PNL_UNKNOWN_KEEP_MS = 30 * 60_000;

/**
 * A ranked account whose total stayed unknowable (`countedTotals`): the values of `UPSERT_COMPLETE` with what still
 * counts, and `$12` when that holds for live markets. A figure never goes up that way.
 */
const LOWER = `UPDATE social_trader_pnl t SET pnl_usd = least(t.pnl_usd, $3::numeric), value_usd = $4::numeric, holdings = $5::jsonb, holdings_total = $6::int,
    wallets_digest = $7, computed_ms = $8::bigint, attempted_ms = $8::bigint, live_holdings = coalesce($10::jsonb, t.live_holdings),
    live_markets = CASE WHEN $12::boolean THEN $9::jsonb || jsonb_build_object('pnl_usd', least((t.live_markets->>'pnl_usd')::numeric, ($9::jsonb->>'pnl_usd')::numeric)::text)
      ELSE coalesce($9::jsonb, t.live_markets) END,
    live_results = CASE WHEN $12::boolean THEN NULL ELSE coalesce($11::jsonb, t.live_results) END
  WHERE t.account_id = $1::uuid AND t.state = $2 AND t.attempted_ms <= $8::bigint
  RETURNING t.state`;

/**
 * An attempt without a complete figure: a ranked row keeps its figure, digest and state, so it
 * stays listed and stays due (its digest still differs). A new account gets a pending row with no
 * figure, and a row with no history so far becomes one (it may have just traded): the empty digest
 * keeps either in the priority queue, retried every `TRADER_PNL_RETRY_MS`.
 */
const UPSERT_ATTEMPT = `INSERT INTO social_trader_pnl AS t (account_id, state, wallets_digest, attempted_ms, live_markets, live_holdings, live_results)
  VALUES ($1::uuid, 'pending', '', $2::bigint, $3::jsonb, $4::jsonb, $5::jsonb)
  ON CONFLICT (account_id) DO UPDATE SET attempted_ms = EXCLUDED.attempted_ms, live_holdings = coalesce(EXCLUDED.live_holdings, t.live_holdings),
    live_markets = coalesce(EXCLUDED.live_markets, t.live_markets), live_results = coalesce(EXCLUDED.live_results, t.live_results),
    state = CASE WHEN t.state = 'no_history' THEN 'pending' ELSE t.state END,
    wallets_digest = CASE WHEN t.state = 'no_history' THEN '' ELSE t.wallets_digest END
  WHERE t.attempted_ms <= EXCLUDED.attempted_ms
  RETURNING t.state`;

/**
 * The tick's two queues. Priority: accounts whose wallets just acted, accounts with no row, and
 * rows whose figure was computed over other wallets than the account's now (a link or an unlink,
 * or a pending row's empty digest) once their retry wait has passed; in that order. `waits` holds
 * the heavy reads' longer waits (a long history, one over every bound): neither queue takes
 * those before their wait has passed (the row keeps its figure meanwhile). Staleness: every other
 * row, the longest unattempted first (a row with no history only every few hours). Ties go to the
 * longest unattempted, so accounts past one tick's capacity are not starved by a fixed order.
 */
export function dueQueues(rows: ReadonlyMap<string, ListableRow>, recent: ReadonlySet<string>, startedMs: number,
  waits: ReadonlyMap<string, number> = new Map()): { priority: string[]; staleIds: string[] } {
  const priority: ListableRow[] = [];
  const stale: ListableRow[] = [];
  for (const row of rows.values()) {
    const since = startedMs - Number(row.attempted_ms);
    const wait = waits.get(row.account_id);
    const waited = since >= (wait ?? 0);
    const changed = row.wallets_digest !== row.current_digest && waited && since >= TRADER_PNL_RETRY_MS;
    if (row.state === null || changed || (waited && recent.has(row.account_id))) priority.push(row);
    else if (waited && (row.state !== "no_history" || since >= TRADER_PNL_NO_HISTORY_RECHECK_MS)) stale.push(row);
  }
  const order = (row: ListableRow) => (row.state === null ? 1 : recent.has(row.account_id) ? 0 : 2);
  priority.sort((a, b) => order(a) - order(b) || Number(a.attempted_ms) - Number(b.attempted_ms) || a.account_id.localeCompare(b.account_id));
  stale.sort((a, b) => Number(a.attempted_ms) - Number(b.attempted_ms) || a.account_id.localeCompare(b.account_id));
  return { priority: priority.map((row) => row.account_id), staleIds: stale.map((row) => row.account_id) };
}

export type TraderPnlRefresher = Readonly<{ tick(signal?: AbortSignal): Promise<TraderPnlTick> }>;

type StoreOutcome = "ranked" | "no_history" | "kept" | "pending" | "superseded";

/**
 * A complete figure's row values. `recent`: the account just traded, so a figure with no history
 * may only mean its trade is not in the read yet (indexed late, or its wallet's sync not past it):
 * stored with an empty digest, it is retried once more within minutes instead of hours.
 */
function completeValues(account: string, priced: PricedTraderAccount, nowMs: number, recent: boolean): readonly unknown[] {
  const digest = walletsDigest(priced.wallets);
  if (!hasHistory(priced)) return [account, "no_history", null, null, "[]", 0, recent ? "" : digest, String(nowMs)];
  return [account, "ranked", priced.pnl.totals.total_usd, priced.portfolio.value_usd,
    JSON.stringify(storedHoldings(priced)), priced.portfolio.holdings?.length ?? 0, digest, String(nowMs)];
}

/** One tick's progress: its start, the accounts that just traded, and what it has done so far. */
type TickRun = {
  readonly started: number;
  readonly signal: AbortSignal | undefined;
  readonly recent: ReadonlySet<string>;
  readonly rows: ReadonlyMap<string, ListableRow>;
  readonly counts: TickCounts;
  readonly overLimit: string[];
  /** Long histories left for the next tick when the budget ran out. */
  skipped: number;
};

function recordOutcome(run: TickRun, outcome: StoreOutcome): void {
  if (outcome === "ranked" || outcome === "no_history") run.counts.complete += 1;
  if (outcome === "ranked") run.counts.ranked += 1;
  else if (outcome === "kept") run.counts.kept += 1;
  else if (outcome === "pending") run.counts.pending += 1;
}

/** Why an account that was priced has no figure. */
function recordReason(run: TickRun, { history, holdings, pnl }: PricedTraderAccount): void {
  if (holdings.sync.status !== "ready") run.counts.unknown_sync += 1;
  else if (!pnl.history_complete) run.counts.unknown_history += 1;
  else for (const reason of unknownReasons(history, pnl)) run.counts[`unknown_${reason}`] += 1;
}

/** Only a wallet over the read's row bound (`overLimit`), not a missing price or curve. */
function overBound(read: PricedTraderAccount | undefined): boolean {
  return read?.history.overLimit === true;
}

export function createTraderPnlRefresher(dependencies: TraderPnlDependencies): TraderPnlRefresher {
  const { replica, primary, write, wallets, now } = dependencies;
  const bounds = dependencies.rows ?? { group: COST_BASIS_ROWS_PER_WALLET, long: TRADER_PNL_LONG_HISTORY_ROWS };
  const histories = createTraderHistories();
  let activeSinceMs: number | null = null;
  // Accounts whose history is over the group bound: priced alone with the long bound, without a
  // group read first, until their whole history fits a group read again.
  const longHistory = new Set<string>();
  // Accounts last found over even the long bound: tried again only every `TRADER_PNL_OVER_LIMIT_RETRY_MS`.
  const overLimitAccounts = new Set<string>();
  /** Since when an account's totals (all markets, live ones) have been unknowable, and not only late. */
  const unknownSince = new Map<string, readonly (number | null)[]>();
  const waits = () => new Map([
    ...[...longHistory].map((account) => [account, TRADER_PNL_RETRY_MS] as const),
    ...[...overLimitAccounts].map((account) => [account, TRADER_PNL_OVER_LIMIT_RETRY_MS] as const),
  ]);

  /**
   * What still counts of the account's totals (all markets, live ones), each once it was unknowable for long enough.
   * Only a history just read says so: a kept one may miss what the indexer has worked out since.
   */
  function countedTotals(account: string, { history, holdings, pnl, livePnl }: PricedTraderAccount, nowMs: number): readonly (string | null)[] {
    const before = unknownSince.get(account);
    const scopes = [pnl, livePnl].map((scope, at) => {
      const counted = countedTotal(history, holdings, scope);
      // One that is only late now says nothing about the time before.
      const since = scope.totals.total_usd !== null ? null : before?.[at] ?? (counted === null ? null : nowMs);
      return { since, counted: since !== null && nowMs - since >= TRADER_PNL_UNKNOWN_KEEP_MS ? counted : null };
    });
    if (scopes.some(({ since }) => since !== null)) unknownSince.set(account, scopes.map(({ since }) => since));
    else unknownSince.delete(account);
    return scopes.map(({ counted }) => counted);
  }

  /** Stores a ranked account's lowered figure. False when there is nothing to lower. */
  async function lower(account: string, priced: PricedTraderAccount, nowMs: number): Promise<boolean> {
    const [all, live] = countedTotals(account, priced, nowMs);
    if (all == null) return false;
    const withTotal = (pnl: SocialPnl, total: string | null | undefined) => total == null ? pnl : { ...pnl, totals: { ...pnl.totals, total_usd: total } };
    const counted = { ...priced, pnl: withTotal(priced.pnl, all), livePnl: withTotal(priced.livePnl, live) };
    const [figure, holdings, results] = liveSnapshot(counted, nowMs);
    const { rows } = await write((tx) => tx.write<{ state: TraderPnlState }>("social_trader_pnl", LOWER,
      [...completeValues(account, counted, nowMs, false), figure, holdings, results, live != null]));
    return rows.length > 0;
  }

  async function store(run: TickRun, account: string, priced: PricedTraderAccount | undefined, nowMs: number, whole: boolean): Promise<void> {
    const complete = priced !== undefined && priced.pnl.totals.total_usd !== null;
    if (priced && !complete) recordReason(run, priced);
    const live = liveSnapshot(priced, nowMs);
    const [figure, , results] = live;
    if (figure !== null && figure !== NO_FIGURE && results === null) run.counts.unmatched_results += 1;
    if (whole && priced && await lower(account, priced, nowMs)) return recordOutcome(run, "kept");
    const result = complete
      ? await write((tx) => tx.write<{ state: TraderPnlState }>("social_trader_pnl", UPSERT_COMPLETE, [...completeValues(account, priced, nowMs, run.recent.has(account)), ...live]))
      : await write((tx) => tx.write<{ state: TraderPnlState }>("social_trader_pnl", UPSERT_ATTEMPT, [account, String(nowMs), ...live]));
    const state = result.rows[0]?.state;
    // No row back: a newer attempt already wrote this account (the guard), so this one counts as neither.
    if (state === undefined) return recordOutcome(run, "superseded");
    if (complete) return recordOutcome(run, state === "ranked" ? "ranked" : "no_history");
    recordOutcome(run, state === "ranked" ? "kept" : "pending");
  }

  const inBudget = (run: TickRun) => now() - run.started < TRADER_PNL_TICK_BUDGET_MS && !run.signal?.aborted;

  /**
   * A read that throws (a statement timeout, the chain read unavailable) prices nobody: each of its
   * accounts then records an attempt (its figure stays), so the queue moves past them instead of
   * failing every tick at its head.
   */
  async function price(run: TickRun, accounts: readonly string[], nowMs: number, options: Parameters<typeof priceTraderAccounts>[4]): Promise<ReadonlyMap<string, PricedTraderAccount>> {
    if (!accounts.length) return new Map();
    try {
      return await priceTraderAccounts(replica(), wallets, accounts, nowMs, options);
    } catch (error) {
      if (run.signal?.aborted) throw error;
      run.counts.failed += accounts.length;
      return new Map();
    }
  }

  /** The figures for a new price, from the histories in memory. */
  function priceKnown(run: TickRun, accounts: readonly string[], nowMs: number): Promise<ReadonlyMap<string, PricedTraderAccount>> {
    return price(run, accounts, nowMs, { known: (account, addresses, holdings) => histories.find(account, walletsDigest(addresses), holdings) });
  }

  /** The figures from the accounts' whole histories, which stay in memory. */
  async function priceWhole(run: TickRun, accounts: readonly string[], nowMs: number, rowsPerWallet: number): Promise<ReadonlyMap<string, PricedTraderAccount>> {
    const priced = await price(run, accounts, nowMs, { rowsPerWallet });
    for (const account of accounts) {
      const read = priced.get(account);
      if (!read) {
        histories.fail(account, run.rows.get(account)!.current_digest, nowMs);
        // One history can fail the whole group: next time each is read alone, so only that one waits again.
        if (accounts.length > 1) longHistory.add(account);
      } else if (!overBound(read)) {
        run.counts.history_reads += 1;
        // The wallets that were read, not the listed ones: one may have been linked in between.
        histories.keep(account, { history: read.history, wallets: walletsDigest(read.wallets), holdings: read.holdings, complete: read.pnl.history_complete, recent: run.recent.has(account) }, nowMs);
      }
    }
    return priced;
  }

  async function priceLong(run: TickRun, account: string): Promise<void> {
    const nowMs = now();
    const read = (await priceWhole(run, [account], nowMs, bounds.long)).get(account);
    run.counts.long_histories += 1;
    if (overBound(read)) {
      run.overLimit.push(account);
      overLimitAccounts.add(account);
    } else if (read) {
      overLimitAccounts.delete(account);
      // Rows across all its wallets within the group bound: every wallet's fit, so group reads take it again.
      if (read.pnl.totals.total_usd !== null && read.history.rows <= bounds.group) longHistory.delete(account);
    }
    await store(run, account, read, nowMs, true);
  }

  /**
   * One group: `due` accounts have their histories read, the long ones after the others, one at a time while the
   * budget lasts (one left over is still due next tick). The other accounts only get a new price.
   */
  async function priceGroup(run: TickRun, taken: readonly string[], due: boolean): Promise<void> {
    const alone = (account: string) => due && longHistory.has(account);
    const group = taken.filter((account) => !alone(account));
    const long = taken.filter(alone);
    const nowMs = now();
    const priced = await (due ? priceWhole(run, group, nowMs, bounds.group) : priceKnown(run, group, nowMs));
    run.counts.priced += group.length;
    for (const account of group) {
      const read = priced.get(account);
      if (!overBound(read)) {
        await store(run, account, read, nowMs, due);
        continue;
      }
      longHistory.add(account);
      long.push(account);
    }
    for (const [index, account] of long.entries()) {
      if (!inBudget(run)) {
        run.skipped += long.length - index;
        return;
      }
      await priceLong(run, account);
    }
  }

  /**
   * The due accounts, split into those whose history is read now and those that only get a new price. Accounts with
   * news go first, then the ones whose read is due longest. `waiting` counts the due ones left for a later tick: they
   * keep their last figure, so none is ever made from a history that is due.
   */
  function planned(run: TickRun, accounts: readonly string[]): { reads: string[]; prices: string[]; waiting: number } {
    const reads: string[] = [];
    const prices: string[] = [];
    const quiet: { account: string; since: number }[] = [];
    for (const account of accounts) {
      const { state, wallets_digest: priced, current_digest: current, attempted_ms: attempted } = run.rows.get(account)!;
      const covered = histories.covers(account, current);
      const news = run.recent.has(account) || state === null || (!covered && priced !== "" && priced !== current);
      const since = histories.nextRead(account, current);
      if (news) reads.push(account);
      else if (since <= run.started) quiet.push({ account, since });
      else if (run.started - Number(attempted) >= TRADER_PNL_PRICE_MS) prices.push(account);
    }
    quiet.sort((a, b) => a.since - b.since);
    reads.push(...quiet.splice(0, TRADER_PNL_QUIET_READS).map(({ account }) => account));
    return { reads, prices, waiting: quiet.length };
  }

  /** Forgets what is kept about every account that is not in `rows`. */
  function keepOnly(rows: ReadonlyMap<string, ListableRow>): void {
    histories.prune(rows);
    for (const accounts of [longHistory, overLimitAccounts, unknownSince]) {
      for (const account of accounts.keys()) if (!rows.has(account)) accounts.delete(account);
    }
  }

  /**
   * Where this tick's activity scan starts. After a gap (another process had the lease, or no tick came through) the
   * process starts as a new one does: nothing it keeps may miss what happened meanwhile, and the accounts that traded
   * then are not all news at once.
   */
  function scanStart(started: number): number {
    const first = started - FIRST_ACTIVITY_LOOKBACK_MS;
    if (activeSinceMs !== null && activeSinceMs >= first) return activeSinceMs;
    keepOnly(new Map());
    return first;
  }

  return {
    async tick(signal) {
      const started = now();
      const scanFrom = scanStart(started);
      const [listable, active] = await Promise.all([
        primary().read<ListableRow>(LISTABLE_SQL),
        replica().read<{ account_id: string }>(ACTIVE_SQL, [String(scanFrom)]),
      ]);
      const rows = new Map(listable.rows.map((row) => [row.account_id, row]));
      const recent = new Set(active.rows.map((row) => row.account_id).filter((id) => rows.has(id)));
      keepOnly(rows);
      for (const account of recent) histories.expire(account);
      const { priority, staleIds } = dueQueues(rows, recent, started, waits());
      const run: TickRun = { started, signal, recent, rows, overLimit: [], skipped: 0,
        counts: { priced: 0, ranked: 0, complete: 0, kept: 0, pending: 0, long_histories: 0, unmatched_results: 0, history_reads: 0, failed: 0,
          unknown_sync: 0, unknown_history: 0, unknown_price: 0, unknown_opening: 0, unknown_claim: 0, unknown_movement: 0, unknown_trade: 0 } };
      const { reads, prices, waiting } = planned(run, [...priority, ...staleIds]);
      let reading = true;
      while ((reads.length || prices.length) && inBudget(run)) {
        const due = (reading && reads.length > 0) || !prices.length;
        reading = !reading;
        await priceGroup(run, (due ? reads : prices).splice(0, LEDGER_ACCOUNTS_PER_READ), due);
      }
      // The next tick's activity scan starts where this one's did, less the indexing lag.
      activeSinceMs = Math.max(scanFrom, started - ACTIVITY_LAG_MS);
      // A ranking still being filled in is checked again on the next read (`traderRankingReady`).
      if (readiness && !readiness.ready) readiness = undefined;
      const { accounts, coins } = histories.size();
      return { ...run.counts, histories_kept: accounts, histories_coins: coins, over_limit: run.overLimit,
        stale_left: reads.length + prices.length + waiting + run.skipped, elapsed_ms: now() - started };
    },
  };
}

/** One listed row: the stored figure and holdings, its rank among every listed account. */
export type RankedTraderRow = Readonly<{
  account_id: string;
  rank: number;
  pnl_usd: string;
  value_usd: string | null;
  holdings: readonly HomeTraderHolding[];
  holdings_total: number;
  /** When the figure was read; null when neither ranking says. */
  computed_ms: number | null;
}>;

export type RankedTradersPage = Readonly<{ rows: readonly RankedTraderRow[]; total: number; global_total: number; page: number }>;

/**
 * `$1` the search term (lowercased, '' for none), `$2` the handle (the term without '@'). Ranks
 * every listed account by its stored figure (ties share a rank, then account id orders them) on
 * the narrow columns, and filters by the account's published identity only. Never by a linked
 * wallet: a wallet search would tell anyone which account owns an address (and a substring match
 * would spell an account's address out one character at a time).
 */
function storedPage(live: boolean): PageStatements {
  const figure = live ? "(t.live_markets->>'pnl_usd')::numeric" : "t.pnl_usd";
  const amounts = live ? "(t.live_markets->>'value_usd')::numeric AS value_usd, (t.live_markets->>'computed_ms')::bigint AS computed_ms" : "t.value_usd, t.computed_ms";
  const holdings = live ? "h.live_holdings AS holdings, (h.live_markets->>'holdings_total')::int AS holdings_total" : "h.holdings, h.holdings_total";
  const matched = `WITH listed AS (
    SELECT t.account_id, ${figure} AS pnl_usd, ${amounts}, i.callsign, i.display_name, i.x_handle,
      rank() OVER (ORDER BY ${figure} DESC) AS rank
    FROM social_trader_pnl t
    JOIN social_accounts a ON a.account_id = t.account_id
    JOIN social_account_identities i ON i.account_id = t.account_id
    WHERE ${live ? "a.portfolio_public AND t.live_markets->>'pnl_usd' IS NOT NULL" : "t.state = 'ranked'"} AND ${LISTABLE_ACCOUNT_SQL}
  ), matched AS (
    SELECT l.* FROM listed l
    WHERE $1 = '' OR strpos(lower(coalesce(l.display_name, '')), $1) > 0
      -- A bare '@' is no handle: it matches no callsign rather than every one.
      OR ($2 <> '' AND (strpos(lower(l.callsign), $2) > 0 OR strpos(lower(coalesce(l.x_handle, '')), $2) > 0))
  )`;

  /** `$3` limit, `$4` offset: the filtered list's page, with its holdings read for the page's rows only. */
  const page = `${matched}, page AS (
    SELECT m.* FROM matched m ORDER BY m.pnl_usd DESC, m.account_id LIMIT $3::int OFFSET $4::int
  )
  SELECT p.account_id::text AS account_id, p.rank::int AS rank, p.pnl_usd::text AS pnl_usd, p.value_usd::text AS value_usd,
    ${holdings}, p.computed_ms::text AS computed_ms,
    (SELECT count(*) FROM matched)::int AS total, (SELECT count(*) FROM listed)::int AS global_total
  FROM page p JOIN social_trader_pnl h ON h.account_id = p.account_id`;

  // Reads must start with SELECT, so the CTEs sit in a subquery.
  const ranked = `SELECT ranked.* FROM (${page}) AS ranked ORDER BY ranked.pnl_usd::numeric DESC, ranked.account_id`;
  const counts = `SELECT counts.* FROM (${matched}
  SELECT (SELECT count(*) FROM matched)::int AS total, (SELECT count(*) FROM listed)::int AS global_total) AS counts`;
  return { ranked, counts };
}

/** `$1` a callsign: the lists of an account the live board shows right now, written with the figure it shows. Older lists would add up to an older figure. */
const RESULTS_SQL = `SELECT t.account_id::text AS account_id, t.live_results AS results
  FROM social_account_identities i
  JOIN social_accounts a ON a.account_id = i.account_id
  JOIN social_trader_pnl t ON t.account_id = i.account_id
  WHERE i.callsign = $1 AND a.portfolio_public AND t.live_markets->>'pnl_usd' IS NOT NULL
    AND t.live_results->>'as_of_ms' = t.live_markets->>'computed_ms' AND ${LISTABLE_ACCOUNT_SQL}`;

export type ListedTrader = Readonly<{ account_id: string; results: HomeTraderResults }>;

/** One listed account and what its figure is the sum of, or null. The primary says who is listed; the coins' names come from the replica. */
export async function readListedTrader(replica: ReadableDatabase, primary: ReadableDatabase, callsign: string): Promise<ListedTrader | null> {
  const row = (await primary.read<{ account_id: string; results: StoredTraderResults | null }>(RESULTS_SQL, [callsign])).rows[0];
  return row?.results ? { account_id: row.account_id, results: namedResults(row.results, await readPnlAssets(replica, resultCoins(row.results))) } : null;
}

const ORIGINAL_PAGE = storedPage(false);
const LIVE_MARKET_PAGE = storedPage(true);

type RankedRow = Readonly<{ account_id: string; rank: number; pnl_usd: string; value_usd: string | null; holdings: HomeTraderHolding[]; holdings_total: number; computed_ms: string | null; total: number; global_total: number }>;

/** Two-decimal text as the wire carries it (`numeric(38, 2)` already has two places). */
function cents(value: string): string {
  return value.includes(".") ? value : `${value}.00`;
}

type PageStatements = Readonly<{ ranked: string; counts: string }>;

/** A page of a ranking; a page past the end is the last page, as the live read served it. */
async function readRankingPage(db: ReadableDatabase, statements: PageStatements, query: Readonly<{ search: string; page: number; limit: number }>): Promise<RankedTradersPage> {
  const term = query.search.toLowerCase();
  const handle = term.replace(/^@/, "");
  const read = (page: number) => db.read<RankedRow>(statements.ranked, [term, handle, query.limit, (page - 1) * query.limit]);
  let page = query.page;
  let result = await read(page);
  let total: number;
  let globalTotal: number;
  if (result.rows.length === 0) {
    const counts = (await db.read<{ total: number; global_total: number }>(statements.counts, [term, handle])).rows[0]!;
    total = counts.total;
    globalTotal = counts.global_total;
    const last = Math.max(1, Math.ceil(total / query.limit));
    if (page > last && total > 0) {
      page = last;
      result = await read(page);
    } else page = Math.min(page, last);
  } else {
    total = result.rows[0]!.total;
    globalTotal = result.rows[0]!.global_total;
  }
  return {
    page, total, global_total: globalTotal,
    rows: result.rows.map((row) => ({
      account_id: row.account_id, rank: row.rank, pnl_usd: cents(row.pnl_usd), value_usd: row.value_usd === null ? null : cents(row.value_usd),
      holdings: row.holdings, holdings_total: row.holdings_total, computed_ms: row.computed_ms === null ? null : Number(row.computed_ms),
    })),
  };
}

/** A page of the stored ranking. */
export function readRankedTraders(db: ReadableDatabase, query: Readonly<{ search: string; page: number; limit: number }>): Promise<RankedTradersPage> {
  return readRankingPage(db, ORIGINAL_PAGE, query);
}

export function readLiveMarketTraders(db: ReadableDatabase, query: Readonly<{ search: string; page: number; limit: number }>): Promise<RankedTradersPage> {
  return readRankingPage(db, LIVE_MARKET_PAGE, query);
}

/**
 * The accounts blast-infra's ranking has a row for and that are listable here right now (its `listed` is up to
 * 30 s old, so a closed account leaves on the next read), each with its stored row when there is one. An
 * account row's entity is the account id as lowercase text; a wallet's is an address, so `entity` is never
 * cast to uuid. A row is an account infra knows, whatever its `complete`, figures or ranks (each may be null).
 */
const INFRA_LISTED_SQL = `FROM chain_read_v1.account_pnl_rank r
      JOIN social_accounts a ON a.account_id::text = r.entity
      JOIN social_account_identities i ON i.account_id = a.account_id
      LEFT JOIN social_trader_pnl t ON t.account_id = a.account_id AND t.state = 'ranked'
      WHERE r.entity_kind = 'account' AND r.listed AND ${LISTABLE_ACCOUNT_SQL}`;

/** infra's figure: an incomplete book's 0 is unknown, not a real zero; its other figures are kept ones or the priced part. */
const INFRA_FIGURE_SQL = "CASE WHEN r.total_usd = 0 AND r.complete IS NOT TRUE THEN NULL ELSE r.total_usd END";

/**
 * Each listed account's figure and its time: infra's (at its market cut, `as_of_ms`; a row without one
 * takes the stored time), else the stored ranking's, so nobody on that board drops off this one. An account
 * with neither is not shown, never as 0, as the stored ranking leaves out its `pending` rows.
 */
const INFRA_FIGURES_SQL = `SELECT f.* FROM (
      SELECT a.account_id, i.callsign, i.display_name, i.x_handle, coalesce(${INFRA_FIGURE_SQL}, t.pnl_usd) AS pnl_usd,
        CASE WHEN ${INFRA_FIGURE_SQL} IS NULL THEN t.computed_ms ELSE coalesce(r.as_of_ms, t.computed_ms) END AS computed_ms
      ${INFRA_LISTED_SQL}
    ) f WHERE f.pnl_usd IS NOT NULL`;

/**
 * blast-infra's ranking (`chain_read_v1.account_pnl_rank`, `BLAST_HOME_TRADERS_INFRA_RANK`), paged as
 * the stored ranking and searched by display name, callsign and X handle: `INFRA_FIGURES_SQL`'s accounts,
 * ranked among themselves by the figure served (ties share a rank, the first is 1). Not by infra's
 * `total_rank`, which covers lone wallets too and is null without a figure. Cents are for display only.
 * Holdings stay the refresher's (`social_trader_pnl`), none when it holds no row.
 */
const INFRA_MATCHED_WITH = `WITH listed AS (
    SELECT g.*, rank() OVER (ORDER BY g.pnl_usd DESC) AS rank FROM (${INFRA_FIGURES_SQL}) g
  ), matched AS (
    -- Never by a linked wallet: a wallet search would tell anyone which account owns an address (and a
    -- substring match would spell an account's address out one character at a time).
    SELECT l.* FROM listed l
    WHERE $1 = '' OR strpos(lower(coalesce(l.display_name, '')), $1) > 0
      OR ($2 <> '' AND (strpos(lower(l.callsign), $2) > 0 OR strpos(lower(coalesce(l.x_handle, '')), $2) > 0))
  )`;

const INFRA_RANKED_WITH = `${INFRA_MATCHED_WITH}, page AS (
    SELECT m.* FROM matched m ORDER BY m.rank, m.account_id LIMIT $3::int OFFSET $4::int
  )
  SELECT p.account_id::text AS account_id, p.rank::int AS rank, round(p.pnl_usd, 2)::text AS pnl_usd, h.value_usd::text AS value_usd,
    coalesce(h.holdings, '[]'::jsonb) AS holdings, coalesce(h.holdings_total, 0) AS holdings_total, p.computed_ms::text AS computed_ms,
    (SELECT count(*) FROM matched)::int AS total, (SELECT count(*) FROM listed)::int AS global_total
  FROM page p LEFT JOIN social_trader_pnl h ON h.account_id = p.account_id`;

const INFRA_RANKED_SQL = `SELECT ranked.* FROM (${INFRA_RANKED_WITH}) AS ranked ORDER BY ranked.rank, ranked.account_id::uuid`;
const INFRA_COUNTS_SQL = `SELECT counts.* FROM (${INFRA_MATCHED_WITH}
  SELECT (SELECT count(*) FROM matched)::int AS total, (SELECT count(*) FROM listed)::int AS global_total) AS counts`;
assertChainReadThroughViews(INFRA_RANKED_SQL);
assertChainReadThroughViews(INFRA_COUNTS_SQL);

/** At most this many listable accounts may still lack a row (or this share of them, if more) when the board switches. */
const READY_MISSING_FLOOR = 5;
const READY_MISSING_SHARE = 0.01;

/**
 * What a probe finds: the accounts this ranking would show, the stored ranking's, and how many of those infra
 * has no row for, with their ids (at most `toleratedMissing` of them).
 */
export type InfraCoverage = Readonly<{ shown: number; stored: number; missing: number; missing_ids: readonly string[]; as_of_ms: string | null }>;

const INFRA_COVERAGE_SQL = `SELECT coverage.* FROM (WITH infra AS MATERIALIZED (
    SELECT a.account_id, r.as_of_ms, coalesce(${INFRA_FIGURE_SQL}, t.pnl_usd) IS NOT NULL AS shown
    ${INFRA_LISTED_SQL}
  ), stored AS MATERIALIZED (
    SELECT t.account_id FROM social_trader_pnl t
    JOIN social_accounts a ON a.account_id = t.account_id
    JOIN social_account_identities i ON i.account_id = t.account_id
    WHERE t.state = 'ranked' AND ${LISTABLE_ACCOUNT_SQL}
  ), absent AS MATERIALIZED (
    -- A set difference, not an anti-join: the planner has no estimate for these sets and could pick a nested loop.
    SELECT s.account_id FROM stored s EXCEPT SELECT l.account_id FROM infra l
  )
  SELECT (SELECT count(*) FROM infra l WHERE l.shown)::int AS shown, (SELECT count(*) FROM stored)::int AS stored,
    (SELECT count(*) FROM absent)::int AS missing,
    ARRAY(SELECT b.account_id::text FROM absent b ORDER BY b.account_id
      LIMIT (SELECT greatest(${READY_MISSING_FLOOR}, ceil(count(*) * ${READY_MISSING_SHARE}::float8)) FROM stored)::int) AS missing_ids,
    (SELECT max(l.as_of_ms) FROM infra l)::text AS as_of_ms) AS coverage`;
assertChainReadThroughViews(INFRA_COVERAGE_SQL);

/**
 * Whether blast-infra's ranking covers the board, read on the primary through the board's own join. Only an
 * account with no listed row is missing (`account-pnl-rank.ts` decides what that does to the board).
 */
export async function readInfraCoverage(primary: ReadableDatabase): Promise<InfraCoverage> {
  return (await primary.read<InfraCoverage>(INFRA_COVERAGE_SQL)).rows[0]!;
}

/** A page of blast-infra's ranking, as `readRankedTraders` serves the stored one. */
export function readInfraRankedTraders(db: ReadableDatabase, query: Readonly<{ search: string; page: number; limit: number }>): Promise<RankedTradersPage> {
  return readRankingPage(db, { ranked: INFRA_RANKED_SQL, counts: INFRA_COUNTS_SQL }, query);
}

const INFRA_PROFITABLE_SQL = `SELECT g.account_id::text AS account_id FROM (${INFRA_FIGURES_SQL}) g
  WHERE g.pnl_usd > 0 ORDER BY g.pnl_usd DESC, g.account_id LIMIT $1::int`;
assertChainReadThroughViews(INFRA_PROFITABLE_SQL);

/** Home's pro traders on blast-infra's ranking: the board's accounts in profit by the figure it shows, best first. */
export async function readInfraProfitableTraders(db: ReadableDatabase, limit: number): Promise<readonly string[]> {
  const { rows } = await db.read<{ account_id: string }>(INFRA_PROFITABLE_SQL, [limit]);
  return rows.map((row) => row.account_id);
}

const READINESS_SQL = `SELECT count(*)::int AS listable, count(*) FILTER (WHERE t.account_id IS NULL)::int AS missing,
    coalesce(bool_or(t.state = 'ranked'), false) AS any_ranked
  FROM social_accounts a
  JOIN social_account_identities i ON i.account_id = a.account_id
  LEFT JOIN social_trader_pnl t ON t.account_id = a.account_id
  WHERE ${LISTABLE_ACCOUNT_SQL}`;

/** How long a readiness answer is reused; once ready it stays ready in this process. */
export const TRADER_RANKING_READINESS_MS = 30_000;
let readiness: { ready: boolean; checkedMs: number } | undefined;

/** How many of `accounts` a ranking may miss and still serve the board: a few, or 1% if that is more. */
export function toleratedMissing(accounts: number): number {
  return Math.max(READY_MISSING_FLOOR, Math.ceil(accounts * READY_MISSING_SHARE));
}

/**
 * Whether the stored ranking serves the board: it has figures, and the refresher's first pass has
 * reached nearly every listable account (a fresh deploy's table fills over its first ticks, and a
 * partial table would rank a few accounts as the whole board). Until then the live read serves.
 * Once ready, this process stays on the stored ranking, so the board never flips between the two.
 */
export async function traderRankingReady(db: ReadableDatabase, nowMs: number): Promise<boolean> {
  if (readiness && (readiness.ready || nowMs - readiness.checkedMs < TRADER_RANKING_READINESS_MS)) return readiness.ready;
  const { rows } = await db.read<{ listable: number; missing: number; any_ranked: boolean }>(READINESS_SQL);
  const { listable = 0, missing = 0, any_ranked = false } = rows[0] ?? {};
  readiness = { ready: any_ranked && missing <= toleratedMissing(listable), checkedMs: nowMs };
  return readiness.ready;
}

/** Tests: forget the readiness answer (each test database starts empty). */
export function resetTraderRankingReadiness(): void {
  readiness = undefined;
}

/** Home's pro traders (`pro-traders.ts`): the stored ranking's accounts in profit, best first. */
export async function readProfitableTraders(db: ReadableDatabase, limit: number): Promise<readonly string[]> {
  const { rows } = await db.read<{ account_id: string }>(`SELECT t.account_id::text AS account_id
    FROM social_trader_pnl t JOIN social_accounts a ON a.account_id = t.account_id JOIN social_account_identities i ON i.account_id = t.account_id
    WHERE t.state = 'ranked' AND t.pnl_usd > 0 AND ${LISTABLE_ACCOUNT_SQL}
    ORDER BY t.pnl_usd DESC, t.account_id LIMIT $1::int`, [limit]);
  return rows.map((row) => row.account_id);
}

/** Pro trader badges must use the same public, filtered totals as the board. */
export async function readLiveProfitableTraders(db: ReadableDatabase, limit: number): Promise<readonly string[]> {
  const { rows } = await db.read<{ account_id: string }>(`SELECT t.account_id::text AS account_id
    FROM social_trader_pnl t JOIN social_accounts a ON a.account_id = t.account_id JOIN social_account_identities i ON i.account_id = t.account_id
    WHERE a.portfolio_public AND (t.live_markets->>'pnl_usd')::numeric > 0 AND ${LISTABLE_ACCOUNT_SQL}
    ORDER BY (t.live_markets->>'pnl_usd')::numeric DESC, t.account_id LIMIT $1::int`, [limit]);
  return rows.map((row) => row.account_id);
}
