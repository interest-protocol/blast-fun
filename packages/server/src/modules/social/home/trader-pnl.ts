import { createHash } from "node:crypto";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { HomeTraderHolding } from "@blast/core/modules/social/contracts/home.ts";
import { pnlAssetIds } from "@blast/server/modules/social/portfolio/pnl.ts";
import type { SocialAccountWalletLister } from "@blast/server/modules/social/accounts/me-route.ts";
import { LEDGER_ACCOUNTS_PER_READ, priceTraderAccounts, type PricedTraderAccount } from "@blast/server/modules/social/home/traders.ts";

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
 * Each tick prices accounts within a time budget, in groups of `LEDGER_ACCOUNTS_PER_READ`, taking
 * groups alternately from:
 * - the priority queue: accounts with no row yet, accounts whose wallets changed since their
 *   figure, and accounts with Blast activity since the last tick;
 * - the staleness queue: every other row, the longest unattempted first, so unrealized PnL that
 *   moves with prices alone is refreshed within one full pass.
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
 * history, not left out. One history this long is held in memory at a time.
 */
export const TRADER_PNL_LONG_HISTORY_ROWS = 250_000;
/** A row still due after an attempt without a complete figure waits this long before the next (so it cannot hold the priority queue). */
export const TRADER_PNL_RETRY_MS = 2 * 60_000;
/** The first tick of a process looks back this far for recent activity. */
const FIRST_ACTIVITY_LOOKBACK_MS = 10 * 60_000;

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

type ListableRow = Readonly<{ account_id: string; state: TraderPnlState | null; wallets_digest: string | null; attempted_ms: string | null; current_digest: string }>;

export type TraderPnlDependencies = Readonly<{
  /** The replica: chain reads and the wallets' holdings and ledgers. */
  replica: () => ReadableDatabase;
  /** The primary: who is listable and the stored rows. */
  primary: () => ReadableDatabase;
  write: <Result>(run: (tx: ModuleTransaction<"social">) => Promise<Result>) => Promise<Result>;
  wallets: SocialAccountWalletLister;
  now: () => number;
}>;

export type TraderPnlTick = Readonly<{
  priced: number;
  ranked: number;
  /** Complete figures this tick (ranked or no history) over accounts priced: the null rate is 1 − this. */
  complete: number;
  kept: number;
  pending: number;
  long_histories: number;
  /** Accounts whose history is longer even than `TRADER_PNL_LONG_HISTORY_ROWS`: kept at their last figure, or unlisted. */
  over_limit: readonly string[];
  /** Rows the staleness queue still had when the tick's budget ran out. */
  stale_left: number;
  elapsed_ms: number;
}>;

/** Sorted addresses' digest: a row computed over other wallets than the account's now is stale. */
export function walletsDigest(addresses: readonly string[]): string {
  return createHash("md5").update([...new Set(addresses)].sort().join(",")).digest("hex");
}

/** Whether a priced account has Blast launch history: its ledger names a launch asset or it holds a launch coin. */
function hasHistory(account: PricedTraderAccount): boolean {
  return pnlAssetIds(account.ledger).length > 0 || Boolean(account.portfolio.holdings?.length);
}

/** The holdings as served (`HomeTraderHolding`), the ten largest, stored with the figure. */
function storedHoldings(account: PricedTraderAccount): readonly HomeTraderHolding[] {
  return (account.portfolio.holdings ?? []).slice(0, 10);
}

const UPSERT_COMPLETE = `INSERT INTO social_trader_pnl AS t
    (account_id, state, pnl_usd, value_usd, holdings, holdings_total, wallets_digest, computed_ms, attempted_ms)
  VALUES ($1::uuid, $2, $3::numeric, $4::numeric, $5::jsonb, $6::int, $7, $8::bigint, $8::bigint)
  ON CONFLICT (account_id) DO UPDATE SET state = EXCLUDED.state, pnl_usd = EXCLUDED.pnl_usd, value_usd = EXCLUDED.value_usd,
    holdings = EXCLUDED.holdings, holdings_total = EXCLUDED.holdings_total, wallets_digest = EXCLUDED.wallets_digest,
    computed_ms = EXCLUDED.computed_ms, attempted_ms = EXCLUDED.attempted_ms
  WHERE t.attempted_ms <= EXCLUDED.attempted_ms`;

/**
 * An attempt without a complete figure: the last known figure, its wallets digest and its state
 * stay, so the row stays listed and stays due (its digest still differs). A new account gets a
 * pending row with no figure (its digest left empty, so it stays in the priority queue).
 */
const UPSERT_ATTEMPT = `INSERT INTO social_trader_pnl AS t (account_id, state, wallets_digest, attempted_ms)
  VALUES ($1::uuid, 'pending', '', $2::bigint)
  ON CONFLICT (account_id) DO UPDATE SET attempted_ms = EXCLUDED.attempted_ms
  WHERE t.attempted_ms <= EXCLUDED.attempted_ms`;

/**
 * The tick's two queues. Priority: accounts with no row, rows whose figure was computed over other
 * wallets than the account's now (a link or an unlink, or a pending row's empty digest) once their
 * retry wait has passed, and accounts whose wallets just acted; new accounts first. Staleness: every
 * other row, the longest unattempted first (a row with no history only every few hours).
 */
function dueQueues(rows: ReadonlyMap<string, ListableRow>, recent: ReadonlySet<string>, startedMs: number): { priority: string[]; staleIds: string[] } {
  const priority: ListableRow[] = [];
  const stale: ListableRow[] = [];
  for (const row of rows.values()) {
    const since = startedMs - Number(row.attempted_ms);
    const changed = row.wallets_digest !== row.current_digest && since >= TRADER_PNL_RETRY_MS;
    if (row.state === null || changed || recent.has(row.account_id)) priority.push(row);
    else if (row.state !== "no_history" || since >= TRADER_PNL_NO_HISTORY_RECHECK_MS) stale.push(row);
  }
  priority.sort((a, b) => Number(a.state !== null) - Number(b.state !== null) || a.account_id.localeCompare(b.account_id));
  stale.sort((a, b) => Number(a.attempted_ms) - Number(b.attempted_ms) || a.account_id.localeCompare(b.account_id));
  return { priority: priority.map((row) => row.account_id), staleIds: stale.map((row) => row.account_id) };
}

export type TraderPnlRefresher = Readonly<{ tick(signal?: AbortSignal): Promise<TraderPnlTick> }>;

export function createTraderPnlRefresher(dependencies: TraderPnlDependencies): TraderPnlRefresher {
  const { replica, primary, write, wallets, now } = dependencies;
  let activeSinceMs: number | null = null;
  // Accounts found to need the long bound: priced alone with it from then on, without a group read first.
  const longHistory = new Set<string>();

  async function store(account: string, priced: PricedTraderAccount | undefined, nowMs: number): Promise<"ranked" | "no_history" | "kept" | "pending"> {
    if (priced && priced.pnl.totals.total_usd !== null) {
      const history = hasHistory(priced);
      const holdings = storedHoldings(priced);
      await write((tx) => tx.write("social_trader_pnl", UPSERT_COMPLETE, [account, history ? "ranked" : "no_history",
        history ? priced.pnl.totals.total_usd : null, history ? priced.portfolio.value_usd : null,
        JSON.stringify(history ? holdings : []), history ? priced.portfolio.holdings?.length ?? 0 : 0,
        walletsDigest(priced.wallets), String(nowMs)]));
      return history ? "ranked" : "no_history";
    }
    const result = await write((tx) => tx.write<{ state: TraderPnlState }>("social_trader_pnl", `${UPSERT_ATTEMPT} RETURNING t.state`, [account, String(nowMs)]));
    return result.rows[0]?.state === "ranked" ? "kept" : "pending";
  }

  return {
    async tick(signal) {
      const started = now();
      const scanFrom = activeSinceMs ?? started - FIRST_ACTIVITY_LOOKBACK_MS;
      const [listable, active] = await Promise.all([
        primary().read<ListableRow>(LISTABLE_SQL),
        replica().read<{ account_id: string }>(ACTIVE_SQL, [String(scanFrom)]),
      ]);
      const rows = new Map(listable.rows.map((row) => [row.account_id, row]));
      const recent = new Set(active.rows.map((row) => row.account_id).filter((id) => rows.has(id)));
      const { priority, staleIds } = dueQueues(rows, recent, started);

      const counts = { priced: 0, ranked: 0, complete: 0, kept: 0, pending: 0, long_histories: 0 };
      const overLimit: string[] = [];
      const record = (outcome: Awaited<ReturnType<typeof store>>) => {
        if (outcome === "ranked" || outcome === "no_history") counts.complete += 1;
        if (outcome === "ranked") counts.ranked += 1;
        else if (outcome === "kept") counts.kept += 1;
        else if (outcome === "pending") counts.pending += 1;
      };
      // A truncated ledger whose wallets are synced is a history over the bound, not a gap in the data.
      const overBound = (read: PricedTraderAccount | undefined) =>
        read !== undefined && read.pnl.totals.total_usd === null && read.ledger.truncated && read.holdings.sync.status === "ready";
      const priceLong = async (account: string) => {
        const nowMs = now();
        const read = (await priceTraderAccounts(replica(), wallets, [account], nowMs, TRADER_PNL_LONG_HISTORY_ROWS)).get(account);
        counts.long_histories += 1;
        if (overBound(read)) overLimit.push(account);
        record(await store(account, read, nowMs));
      };
      let fromPriority = priority.length > 0;
      while ((priority.length || staleIds.length) && now() - started < TRADER_PNL_TICK_BUDGET_MS && !signal?.aborted) {
        const queue = (fromPriority && priority.length) || !staleIds.length ? priority : staleIds;
        fromPriority = !fromPriority;
        const taken = queue.splice(0, LEDGER_ACCOUNTS_PER_READ);
        const group = taken.filter((account) => !longHistory.has(account));
        const nowMs = now();
        const priced = await priceTraderAccounts(replica(), wallets, group, nowMs);
        const long = taken.filter((account) => longHistory.has(account));
        counts.priced += taken.length;
        for (const account of group) {
          const read = priced.get(account);
          if (overBound(read)) {
            longHistory.add(account);
            long.push(account);
          } else record(await store(account, read, nowMs));
        }
        for (const account of long) await priceLong(account);
      }
      // The next tick's activity scan starts where this one's did, less a minute for indexing lag.
      activeSinceMs = Math.max(scanFrom, started - 60_000);
      return { ...counts, over_limit: overLimit, stale_left: staleIds.length, elapsed_ms: now() - started };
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
  computed_ms: number;
}>;

export type RankedTradersPage = Readonly<{ rows: readonly RankedTraderRow[]; total: number; global_total: number; page: number }>;

/**
 * `$1` the search term (lowercased, '' for none), `$2` the handle (the term without '@'),
 * `$3` limit, `$4` offset. Ranks every listed account by its stored figure (ties share a rank,
 * then account id orders them), filters by identity or a linked wallet, and pages the filtered list.
 */
const RANKED_WITH = `WITH listed AS (
    SELECT t.account_id, t.pnl_usd, t.value_usd, t.holdings, t.holdings_total, t.computed_ms,
      i.callsign, i.display_name, i.x_handle,
      rank() OVER (ORDER BY t.pnl_usd DESC) AS rank
    FROM social_trader_pnl t
    JOIN social_accounts a ON a.account_id = t.account_id
    JOIN social_account_identities i ON i.account_id = t.account_id
    WHERE t.state = 'ranked' AND ${LISTABLE_ACCOUNT_SQL}
  ), wallet_hits AS (
    -- One scan of the owners view (it ranks claimants by address, so a per-row lookup would repeat it).
    SELECT DISTINCT o.account_id FROM social_wallet_owners o WHERE $1 <> '' AND strpos(lower(o.address), $1) > 0
  ), matched AS (
    SELECT l.* FROM listed l
    WHERE $1 = '' OR strpos(lower(coalesce(l.display_name, '')), $1) > 0 OR strpos(lower(l.callsign), $2) > 0
      OR strpos(lower(coalesce(l.x_handle, '')), $2) > 0
      OR l.account_id IN (SELECT h.account_id FROM wallet_hits h)
  )
  SELECT m.account_id::text AS account_id, m.rank::int AS rank, m.pnl_usd::text AS pnl_usd, m.value_usd::text AS value_usd,
    m.holdings, m.holdings_total, m.computed_ms::text AS computed_ms,
    (SELECT count(*) FROM matched)::int AS total, (SELECT count(*) FROM listed)::int AS global_total
  FROM matched m
  ORDER BY m.pnl_usd DESC, m.account_id
  LIMIT $3::int OFFSET $4::int`;

// Reads must start with SELECT (`assertReadOnlyStatement`), so the CTEs sit in a subquery.
const RANKED_SQL = `SELECT ranked.* FROM (${RANKED_WITH}) AS ranked ORDER BY ranked.pnl_usd::numeric DESC, ranked.account_id`;
const COUNTS_SQL = `SELECT counts.* FROM (${RANKED_WITH.replace(/SELECT m\.account_id[\s\S]*$/, "SELECT (SELECT count(*) FROM matched)::int AS total, (SELECT count(*) FROM listed)::int AS global_total")}) AS counts`;

type RankedRow = Readonly<{ account_id: string; rank: number; pnl_usd: string; value_usd: string | null; holdings: HomeTraderHolding[]; holdings_total: number; computed_ms: string; total: number; global_total: number }>;

/** Two-decimal text as the wire carries it (`numeric(38, 2)` already has two places). */
function cents(value: string): string {
  return value.includes(".") ? value : `${value}.00`;
}

/** A page of the stored ranking; a page past the end is the last page, as the live read served it. */
export async function readRankedTraders(db: ReadableDatabase, query: Readonly<{ search: string; page: number; limit: number }>): Promise<RankedTradersPage> {
  const term = query.search.toLowerCase();
  const handle = term.replace(/^@/, "");
  const read = (page: number) => db.read<RankedRow>(RANKED_SQL, [term, handle, query.limit, (page - 1) * query.limit]);
  let page = query.page;
  let result = await read(page);
  let total: number;
  let globalTotal: number;
  if (result.rows.length === 0) {
    const counts = (await db.read<{ total: number; global_total: number }>(COUNTS_SQL, [term, handle])).rows[0]!;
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
      holdings: row.holdings, holdings_total: row.holdings_total, computed_ms: Number(row.computed_ms),
    })),
  };
}

/** Whether the stored ranking has any listed figure yet (a fresh deploy's table is empty until the first ticks). */
export async function hasRankedTraders(db: ReadableDatabase): Promise<boolean> {
  const { rows } = await db.read<{ any: boolean }>(`SELECT EXISTS (SELECT 1 FROM social_trader_pnl WHERE state = 'ranked') AS any`);
  return rows[0]?.any === true;
}

/** Home's pro traders (`pro-traders.ts`): the stored ranking's accounts in profit, best first. */
export async function readProfitableTraders(db: ReadableDatabase, limit: number): Promise<readonly string[]> {
  const { rows } = await db.read<{ account_id: string }>(`SELECT t.account_id::text AS account_id
    FROM social_trader_pnl t JOIN social_accounts a ON a.account_id = t.account_id JOIN social_account_identities i ON i.account_id = t.account_id
    WHERE t.state = 'ranked' AND t.pnl_usd > 0 AND ${LISTABLE_ACCOUNT_SQL}
    ORDER BY t.pnl_usd DESC, t.account_id LIMIT $1::int`, [limit]);
  return rows.map((row) => row.account_id);
}
