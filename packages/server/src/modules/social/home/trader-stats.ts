import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { HomeTraderStats } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { HOME_LAUNCHER_PARAM, HOME_TOP25_PARAM } from "@blast/core/modules/social/contracts/home.ts";
import { LAUNCH_ROLES } from "@blast/server/modules/social/home/launch-roles.ts";
import { BudgetLapsed, optionalSource, withinBudget } from "@blast/server/modules/social/optional-source.ts";
import { socialParameter, socialSingle } from "@blast/server/modules/social/route-kit/validation.ts";
import { LRUCache } from "lru-cache";
import { z } from "zod";

import { addDecimal, shareBps } from "./aggregate.ts";
import type { HomeBounds, SideRow } from "./sql.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";

/**
 * A holder balance from `chain_read_v1.coin_balances`, where the view's own rows are not a position ($2: the addresses
 * left out). With `services` (`HomeBounds.hasWalletServices`), a wallet blast-infra lists as a service is left out too:
 * Blast's own wallets, burn addresses, routers and exchanges hold fees, burns and custody, not a trader's position.
 */
export function holderBalanceSql(services: boolean): string {
  return `cb.balance > 0 AND ${positionWalletSql("cb.owner", "cb.owner = ANY($2::text[])", services)}`;
}

/** The wallet half of `holderBalanceSql`: `wallet` may hold a position. `leftOut` is the condition that the coins' own supply addresses hold it. */
export function positionWalletSql(wallet: string, leftOut: string, services: boolean): string {
  return `NOT (${leftOut})
        AND ${wallet} <> ('0x' || repeat('0', 64))
        AND NOT EXISTS (SELECT 1 FROM chain_read_v1.pools pl WHERE pl.pool_key = ${wallet})${services ? `
        AND NOT EXISTS (SELECT 1 FROM chain_read_v1.wallet_services ws WHERE ws.owner = ${wallet})` : ""}`;
}

/** The coin facts the holder health needs: what it is, and the addresses that hold its supply rather than a position. */
export type TraderStatsCoin = Readonly<{ coin_type: string; presale_id: string | null; pool_id: string | null; launch_id: string | null }>;

/** The holder ranks the read sums: Top 10 from the first ten, Top 25 from all of them. */
export const HOLDER_HEALTH_TOP = 25;
const TOP10 = 10;

export type HolderHealthRow = Readonly<{
  coin_type: string;
  /** The ten largest wallets' balances summed, atoms: 0 for a Blast coin no wallet holds, null for another coin without a holder row. */
  top10: string | null;
  /** The 25 largest wallets' balances summed, atoms, under the same rule as `top10`. */
  top25: string | null;
  /** The coin's dev now (`chain_read_v1.launch_roles.dev`); null when no wallet is known, or the coin was not launched on Blast. */
  dev: string | null;
  dev_balance: string | null;
  dev_sold: boolean;
  /** The launcher's balance, and all it ever bought and sold of the coin, atoms; null while it is the dev itself. */
  launcher?: Readonly<{ balance: string; bought: string; sold: string }> | null;
  /** Read with blast-infra's listed service wallets left out of `top10` (the reader may read the list). */
  services_excluded?: boolean;
}>;

/**
 * The holder half of the live `coin_stats.health` frame, as of the read, for the page's coins
 * (blast-infra `holder_health.rs` and `committed_reads/holders.rs`):
 *
 * - **Top 10 and Top 25**: the 25 largest balances in `chain_read_v1.coin_balances`, one wallet each,
 *   largest first, as the indexer's holders read ranks them; Top 10 sums the first ten, Top 25 all of
 *   them (`holderHealthOf`). `0x0`, the sale's own object, any pool address and any listed service
 *   wallet are left out (`holderBalanceSql`: they hold the supply, fees or burns, not a position).
 * - **Dev**: the wallet that earns the coin's fees now, as the coin page's Holders names it: the launcher until
 *   the fee cap is claimed, then the cap's owner. A coin with no launch role (a sale's, an ecosystem coin) has no dev.
 * - **Dev sold**: that wallet ever signed a sell of the coin, on the curve or a venue
 *   (`chain_read_v1.activity`, by its `(actor, timestamp_ms)` index, so only the dev's rows are read).
 * - **Launcher**: the wallet that launched the coin, only once another wallet is the dev. What it bought and sold is
 *   added up as the indexer does for `dev_bought_bps` and `dev_sold_meme_bps`. Read whether or not the page asks for
 *   it, since the rows are held for every page: it costs a read only on a coin whose fee cap moved.
 *
 * $1 coin types, $2 the addresses left out, $3 the market checkpoint. Each step reads by index, bounded per coin.
 */
const holderHealthSql = (services: boolean) => `SELECT health.* FROM (
  SELECT c.coin_type, k.coin_type IS NOT NULL AS tracked, top.balances AS top, r.dev, dev.balance::text AS dev_balance,
    r.dev IS NOT NULL AND EXISTS (
      SELECT 1 FROM chain_read_v1.activity a
      WHERE a.actor = r.dev AND a.coin_type = c.coin_type AND a.kind = 'trade_sell' AND a.checkpoint <= $3::bigint
        AND NOT ${UNSOLD_LEFTOVER}
    ) AS dev_sold, launcher.figures AS launcher
  FROM (SELECT DISTINCT unnest($1::text[]) AS coin_type) c
  LEFT JOIN chain_read_v1.coins k ON k.coin_type = c.coin_type
  LEFT JOIN ${LAUNCH_ROLES} r ON r.coin_type = c.coin_type
  CROSS JOIN LATERAL (
    SELECT array_agg(t.balance::text ORDER BY t.balance DESC, t.owner) AS balances FROM (
      SELECT cb.balance, cb.owner FROM chain_read_v1.coin_balances cb
      WHERE cb.coin_type = c.coin_type AND ${holderBalanceSql(services)}
      ORDER BY cb.balance DESC, cb.owner
      LIMIT ${HOLDER_HEALTH_TOP}) t
  ) top
  LEFT JOIN LATERAL (
    SELECT sum(cb.balance) AS balance FROM chain_read_v1.coin_balances cb
    WHERE cb.coin_type = c.coin_type AND cb.owner = r.dev
  ) dev ON r.dev IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT json_build_object(
      'balance', (SELECT coalesce(sum(cb.balance), 0)::text FROM chain_read_v1.coin_balances cb
        WHERE cb.coin_type = c.coin_type AND cb.owner = r.launcher),
      'bought', coalesce(sum(a.coin_amount) FILTER (WHERE a.kind = 'trade_buy'), 0)::text,
      'sold', coalesce(sum(a.coin_amount) FILTER (WHERE a.kind = 'trade_sell'), 0)::text) AS figures
    FROM chain_read_v1.activity a
    WHERE a.actor = r.launcher AND a.coin_type = c.coin_type
      AND a.kind IN ('trade_buy', 'trade_sell') AND a.checkpoint <= $3::bigint AND NOT ${UNSOLD_LEFTOVER}
    HAVING r.launcher IS DISTINCT FROM r.dev
  ) launcher ON true
) AS health`;
const HOLDER_HEALTH_SQL = holderHealthSql(false);
const HOLDER_HEALTH_SERVICES_SQL = holderHealthSql(true);
assertChainReadThroughViews(HOLDER_HEALTH_SQL);
assertChainReadThroughViews(HOLDER_HEALTH_SERVICES_SQL);

/** A holder health row as the statement returns it: the coin's largest balances, largest first (null when no wallet holds it). */
export type HolderHealthSqlRow = Readonly<Omit<HolderHealthRow, "top10" | "top25"> & { tracked: boolean; top: readonly string[] | null }>;

/**
 * The row's Top 10 and Top 25 from its largest balances: the first ten summed, and the first 25. A Blast coin
 * (`tracked`) no wallet holds sums to 0; another coin with no holder row has neither.
 */
export function holderHealthOf({ tracked, top, ...row }: HolderHealthSqlRow): HolderHealthRow {
  if (top === null && !tracked) return { ...row, top10: null, top25: null };
  const balances = (top ?? []).slice(0, HOLDER_HEALTH_TOP);
  const sum = (ranks: readonly string[]) => ranks.reduce(addDecimal, "0");
  return { ...row, top10: sum(balances.slice(0, TOP10)), top25: sum(balances) };
}

/** Each coin's holder health row, keyed by coin type; one statement for the page. */
export async function readHolderHealth(db: ReadableDatabase, coins: readonly TraderStatsCoin[], bounds: Pick<HomeBounds, "marketCheckpoint" | "hasWalletServices">): Promise<ReadonlyMap<string, HolderHealthRow>> {
  if (coins.length === 0) return new Map();
  const excluded = [...new Set(coins.flatMap((coin) => [coin.presale_id, coin.pool_id, coin.launch_id].filter((id): id is string => typeof id === "string")))];
  const sql = bounds.hasWalletServices ? HOLDER_HEALTH_SERVICES_SQL : HOLDER_HEALTH_SQL;
  const { rows } = await db.read<HolderHealthSqlRow>(sql, [coins.map((coin) => coin.coin_type), excluded, bounds.marketCheckpoint]);
  return new Map(rows.map((row) => {
    const health = holderHealthOf(row);
    return [row.coin_type, bounds.hasWalletServices ? { ...health, services_excluded: true } : health];
  }));
}

/** `<param>=1` asks the read's trader stats for that figure too. Any other value is `invalid_parameter`. */
export function parseOptIn(params: URLSearchParams, param: typeof HOME_TOP25_PARAM | typeof HOME_LAUNCHER_PARAM): boolean {
  return socialParameter(z.literal("1").nullable(), socialSingle(params, param), param) !== null;
}

/**
 * Ours, like the hour count's: how long a Discover read waits for the holder health beside its other reads. Past
 * the budget the page ships each coin's held holder health (`holderHealthWithin`), or no `trader_stats` for a coin
 * with none.
 */
export const HOLDER_HEALTH_BUDGET_MS = 400;
/**
 * Ours: the same wait for a page with a coin that has nothing held (a server's first look at it). Shipping it blank costs
 * the trader far longer: that page is kept for 10 s and served once more while it renews, about 18 s without Top 10, Dev
 * and Net. In two hours of production logs (2026-12-23) no sampled read took a full second.
 */
export const HOLDER_HEALTH_COLD_BUDGET_MS = 1_500;
/**
 * Ours: when the database cancels the holder health read. Well past the budget, so a read the page stopped
 * waiting for (live responses sat near the budget, and a cold one ran past a second) still lands and fills the
 * hold for the next page instead of being cancelled as wasted work. One read per coin set runs at a time.
 */
export const HOLDER_HEALTH_STATEMENT_TIMEOUT_MS = 1_500;
/**
 * Ours: how long a read waits for a connection before it is dropped. Past the budget too: the read itself takes about
 * 20 ms, so on a busy pool a page misses it by waiting, and dropping it left the coin without Top 10 and Dev until a
 * page found the pool free.
 */
export const HOLDER_HEALTH_START_MS = 2_000;
/**
 * Ours: when a running read gives up its slot even if it never settled (a connection that hangs before the
 * statement timeout applies). Two seconds past its latest start and the timeout, so a read the database will cancel
 * always settles first.
 */
export const HOLDER_HEALTH_SLOT_MS = HOLDER_HEALTH_START_MS + HOLDER_HEALTH_STATEMENT_TIMEOUT_MS + 2_000;

/**
 * Ours: how long a coin's last good holder health (and supply) stands in for a page whose read missed its budget
 * or was skipped. Top 10 and Dev move with transfers, far slower than price, and Trending's live frames correct
 * them within seconds. Half a minute keeps the oldest share a trader can see near two minutes: this hold, plus the
 * page caches' 30 s (`HOME_PAGE_READ_TTL_MS` and its stale window), plus the web's own 60 s hold.
 */
export const HOLDER_HEALTH_HOLD_MS = 30_000;
/**
 * Ours: a page whose every coin has holder health younger than this reads none. Several Discover pages (windows,
 * flag sets) show the same coins within seconds of each other; a share this young is as good as a new read.
 */
export const HOLDER_HEALTH_FRESH_MS = 15_000;
/**
 * Ours: how many coins one process holds. Every Home list's trading coins (each page about 30, a few dozen
 * pages) fit with room; past it the least recently read coin goes first. Each row is a few short strings.
 */
export const HOLDER_HEALTH_HOLD_COINS = 2_000;
/**
 * Ours: how many holder health reads one process runs at once (`BLAST_HOME_HOLDER_HEALTH_READS`). A read the page
 * stopped waiting for keeps its replica connection up to `HOLDER_HEALTH_STATEMENT_TIMEOUT_MS`; two cover the
 * distinct coin sets Trending asks for at once (unmeasured), and past them a page serves its held rows.
 */
export const HOLDER_HEALTH_READS_DEFAULT = 2;

const SOURCE = "home_holder_health";
/** A held row, when it was read, and the market checkpoint its read was as of. */
type HeldHealth = Readonly<{ row: HolderHealthRow; atMs: number; checkpoint: number }>;
type HealthRows = ReadonlyMap<string, HolderHealthRow>;

/** Each coin's last good holder health and supply, and the holder health reads running now (one per coin set). */
export type HolderHealthHold = Readonly<{
  /**
   * The page's holder health within `budgetMs`, or within `coldMs` when a coin of it has nothing held. A read that misses the budget, even while it waits for a connection
   * (`startMs`), keeps going and fills the hold when it lands, so the next page has it; this page gets each coin's held
   * row instead, and a coin with none goes without (null when no coin has one). A page joins a running read of its coin set. It reads nothing when every
   * coin is held younger than `HOLDER_HEALTH_FRESH_MS`, or when `maxReads` reads already run: it serves what is held.
   */
  read(coins: readonly TraderStatsCoin[], read: (startBy: AbortSignal) => Promise<HealthRows>, budgetMs: number, checkpoint: number, coldMs?: number): Promise<HealthRows | null>;
  /** The coin's supply for its shares: this page's when known (and then held), else its last good one, else null. */
  supply(coinType: string, supply: string | null): string | null;
}>;

export type HolderHealthHoldOptions = Readonly<{ maxReads?: number; startMs?: number; slotMs?: number; now?: () => number }>;

export function createHolderHealthHold({ maxReads = HOLDER_HEALTH_READS_DEFAULT, startMs = HOLDER_HEALTH_START_MS, slotMs = HOLDER_HEALTH_SLOT_MS, now = Date.now }: HolderHealthHoldOptions = {}): HolderHealthHold {
  const options = { max: HOLDER_HEALTH_HOLD_COINS, ttl: HOLDER_HEALTH_HOLD_MS, perf: { now } };
  const rows = new LRUCache<string, HeldHealth>(options);
  const supplies = new LRUCache<string, string>(options);
  // Bounded by `maxReads`: a key enters only below the cap, and leaves when its read settles or after `slotMs`.
  const running = new Map<string, Promise<HealthRows>>();
  const start = (key: string, read: (startBy: AbortSignal) => Promise<HealthRows>, checkpoint: number) => {
    const free = () => { if (running.get(key) === settled) running.delete(key); };
    const stuck = setTimeout(() => {
      observeMetric("social.source", { source: SOURCE, outcome: "stuck" });
      free();
    }, slotMs);
    stuck.unref();
    // Through a resolved promise, so a read that throws synchronously still settles here (and `settled` exists
    // before the `stuck` timer can call `free`).
    const settled: Promise<HealthRows> = Promise.resolve().then(() => read(AbortSignal.timeout(startMs))).then((answer) => {
      const atMs = now();
      for (const [coinType, row] of answer) {
        // Reads land out of order: one as of an older checkpoint never replaces a newer row (a dev's sell stays seen).
        const prior = rows.get(coinType);
        if (prior && prior.checkpoint > checkpoint) continue;
        rows.set(coinType, { row, atMs, checkpoint });
      }
      return answer;
    }).finally(() => {
      clearTimeout(stuck);
      free();
    });
    running.set(key, settled);
    return settled;
  };
  const heldOf = (types: readonly string[]) => new Map(types.flatMap((coinType) => {
    const entry = rows.get(coinType);
    return entry ? [[coinType, entry] as const] : [];
  }));
  const rowsOf = (held: ReadonlyMap<string, HeldHealth>) => held.size > 0 ? new Map([...held].map(([coinType, entry]) => [coinType, entry.row])) : null;
  const hold: HolderHealthHold = {
    async read(coins, read, budgetMs, checkpoint, coldMs = budgetMs) {
      const types = [...new Set(coins.map((coin) => coin.coin_type))].sort();
      const held = heldOf(types);
      const nowMs = now();
      if (held.size === types.length && [...held.values()].every((entry) => nowMs - entry.atMs < HOLDER_HEALTH_FRESH_MS)) return rowsOf(held);
      const waitMs = held.size === types.length ? budgetMs : coldMs;
      const key = types.join(",");
      const joined = running.get(key);
      if (!joined && running.size >= maxReads) {
        // A cold process: the running reads may hold this page's coins. Wait for them within this page's budget.
        observeMetric("social.source", { source: SOURCE, outcome: "busy" });
        if (held.size === types.length) {
          await settledWithin(waitMs, [...running.values()]);
          return rowsOf(heldOf(types));
        }
        // Their coins may be others: once one of them frees its slot, this page's own read takes it.
        const askedMs = performance.now();
        await settledWithin(waitMs, [Promise.race(running.values())]);
        const leftMs = waitMs - (performance.now() - askedMs);
        return leftMs > 0 ? hold.read(coins, read, leftMs, checkpoint) : rowsOf(heldOf(types));
      }
      const fresh = await withinBudget(SOURCE, (lapsed) => optionalSource(SOURCE, async () => {
        try {
          return await (joined ?? start(key, read, checkpoint));
        } catch (error) {
          // Past this page's budget the failure is the lapse's, already counted as late.
          if (lapsed.aborted) throw new BudgetLapsed(`${SOURCE}: failed after its budget lapsed`, { cause: error });
          // A joined read dropped at `startMs` is late for this page too.
          if (error instanceof BudgetLapsed) observeMetric("social.source", { source: SOURCE, outcome: "late" });
          throw error;
        }
      }, null), waitMs, null);
      // The hold as it is now: a read that landed while this page waited may have filled it, or holds a newer row
      // than the read this page joined.
      const landed = rowsOf(heldOf(types));
      return fresh && landed ? new Map([...fresh, ...landed]) : fresh ?? landed;
    },
    supply(coinType, supply) {
      if (supply === null) return supplies.get(coinType) ?? null;
      supplies.set(coinType, supply);
      return supply;
    },
  };
  return hold;
}

/** Until every read settles (failed ones included) or `ms` pass, whichever is first. */
async function settledWithin(ms: number, reads: readonly Promise<unknown>[]): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([Promise.allSettled(reads), new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** `hold.read`, or without a hold the read alone within its budget: a miss is null for the whole page. */
export function holderHealthWithin(
  hold: HolderHealthHold | undefined,
  coins: readonly TraderStatsCoin[],
  read: (startBy: AbortSignal) => Promise<HealthRows>,
  budgetMs: number,
  checkpoint: number,
  coldMs = budgetMs,
): Promise<HealthRows | null> {
  if (hold) return hold.read(coins, read, budgetMs, checkpoint, coldMs);
  return withinBudget(SOURCE, (lapsed) => optionalSource(SOURCE, async () => {
    try {
      return await read(lapsed);
    } catch (error) {
      throw lapsed.aborted ? new BudgetLapsed(`${SOURCE}: failed after its budget lapsed`, { cause: error }) : error;
    }
  }, null), budgetMs, null);
}

/** Dollars to the cent as text, never "-0.00". */
export function centsText(usd: number): string {
  return (Math.round(usd * 100) / 100 || 0).toFixed(2);
}

/**
 * A filling curve's net flow in the window from its activity sides: dollars bought less dollars
 * sold. Null when a trade on either side is unpriced, since the net would then be a guess.
 */
export function sidesNetUsd(sides: readonly Pick<SideRow, "kind" | "usd" | "unpriced">[]): string | null {
  let net = 0;
  for (const row of sides) {
    const sign = row.kind === "trade_buy" ? 1 : row.kind === "trade_sell" ? -1 : 0;
    if (sign === 0) continue;
    if (Number(row.unpriced) > 0 || row.usd === null) return null;
    net += sign * Number(row.usd);
  }
  return centsText(net);
}

/** What a read's trader stats carry beyond the original fields: `top25` adds `top25_bps` (`HOME_TOP25_PARAM`), `launcher` adds `launcher` (`HOME_LAUNCHER_PARAM`). */
export type TraderStatsFields = Readonly<{ top25?: boolean; launcher?: boolean }>;

/** A trade total as basis points of live supply, floored like the indexer's. Rebuys can take it past the whole supply. */
function tradedBps(atoms: string, supply: string | null): number | null {
  return supply === null || !/^\d+$/.test(supply) || BigInt(supply) === 0n ? null : Number((BigInt(atoms) * 10_000n) / BigInt(supply));
}

function launcherOf({ balance, bought, sold }: NonNullable<HolderHealthRow["launcher"]>, supply: string | null): NonNullable<HomeTraderStats["launcher"]> {
  return { bps: shareBps(balance, supply), sold: sold !== "0", bought_bps: tradedBps(bought, supply), sold_bps: tradedBps(sold, supply) };
}

/**
 * A page row's `trader_stats`, or none. The read answers every coin it is asked, so only a held fallback lacks a
 * row, and that coin goes without. A Top 10 or a dev whose share cannot be placed (`shareBps` is null: the supply
 * unknown, 0, or below the balance) would read as "no share", so that coin goes without too until it can; an
 * untracked Top 10 with no dev needs no supply and stands. A Top 25 that cannot be placed only leaves out
 * `top25_bps`: asking for more never returns less.
 */
export function knownTraderStatsOf(health: HolderHealthRow | undefined, supply: string | null, netUsd: string | null, netAsOfMs: number, fields: TraderStatsFields = {}): HomeTraderStats | undefined {
  if (!health) return undefined;
  const { top25_bps, ...stats } = traderStatsOf(health, supply, netUsd, netAsOfMs, fields);
  // A share that cannot be placed (no supply, a supply of 0, or one below what is held) is not "no share".
  if ((health.top10 !== null && stats.top10_bps === null) || (stats.dev !== null && stats.dev.bps === null)) return undefined;
  if (top25_bps === undefined || (health.top25 !== null && top25_bps === null)) return stats;
  const { top10_bps, ...rest } = stats;
  return { top10_bps, top25_bps, ...rest };
}

/**
 * The row's `trader_stats`: the holder health over the coin's live supply, and the window's net with the time it
 * was counted to. `top25_bps` and `launcher` only when `fields` asks: a tab from before the field refuses stats that carry it.
 */
export function traderStatsOf(health: HolderHealthRow | undefined, supply: string | null, netUsd: string | null, netAsOfMs: number, fields: TraderStatsFields = {}): HomeTraderStats {
  const top10 = health?.top10 ?? null;
  const top10Bps = top10 === null ? null : shareBps(top10, supply);
  const top25 = health?.top25 ?? null;
  return {
    top10_bps: top10Bps,
    ...(fields.top25 === true && { top25_bps: top25 === null ? null : shareBps(top25, supply) }),
    dev: health?.dev ? { bps: shareBps(health.dev_balance ?? "0", supply), sold: health.dev_sold } : null,
    ...(fields.launcher === true && health?.launcher && { launcher: launcherOf(health.launcher, supply) }),
    net_usd: netUsd,
    net_as_of_ms: netUsd === null ? null : netAsOfMs,
    // Only once the list is read and there is a figure, so the label that states the rule never shows before the
    // rule applies or beside no figure.
    ...(health?.services_excluded && top10Bps !== null ? { top10_excludes_services: true as const } : {}),
  };
}
