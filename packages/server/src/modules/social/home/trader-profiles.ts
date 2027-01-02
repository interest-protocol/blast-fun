import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { assertChainReadThroughViews, throughViews } from "@blast/core/modules/database/modules.ts";
import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { traderProfileKey, type TraderProfile, type TradeTraderWithReturn, type TraderProfileRequest, type TraderProfiles } from "@blast/core/modules/social/contracts/trader-profiles.ts";

import { readBlocksWith } from "../known-buys/read.ts";
import { readSellReturns } from "./sell-returns.ts";
import { homeListCoinSources } from "@blast/server/modules/social/home/sources.ts";

/**
 * Public identities only, named at each trade's time; one bounded indexed lookup. Each says whether the account shows
 * its portfolio as well: the rule for a trade's name is wider than the one for a holding's (`sharedWalletsOfSql`).
 */
export const readTraderProfiles = async (db: ReadableDatabase, traders: readonly TraderProfileRequest[]): Promise<TraderProfiles> => (await readTradersFor(db, traders, null)).profiles;

/**
 * The same for one reader. Somebody they blocked, or who blocked them, is nobody to them; when that can't be read, nothing
 * is answered. `blocked`: the keys (`traderProfileKey`) of those people's trades, of which no figure is told either.
 */
export async function readTradersFor(db: ReadableDatabase, traders: readonly TraderProfileRequest[], reader: Readonly<{ accountId: string; primary: ReadableDatabase }> | null): Promise<Readonly<{ profiles: TraderProfiles; blocked: ReadonlySet<string> }>> {
  const { rows } = await db.read<{ address: string; timestamp_ms: string; account_id: string | null; callsign: string | null; avatar_url: string | null; shares_portfolio: boolean | null }>(`
    SELECT * FROM (WITH requested AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(address text, timestamp_ms bigint)
    ), named AS MATERIALIZED (
      ${namedWalletsOfSql("ARRAY(SELECT r.address FROM requested r)")}
    )
    SELECT r.address, r.timestamp_ms::text, p.account_id::text, p.callsign, p.avatar_url, p.shares_portfolio
    FROM requested r
    LEFT JOIN LATERAL (
      SELECT n.account_id, i.callsign, i.avatar_url, a.portfolio_public AS shares_portfolio
      FROM named n JOIN social_account_identities i ON i.account_id = n.account_id
      JOIN social_accounts a ON a.account_id = n.account_id
      WHERE n.address = r.address AND n.named_from_ms <= r.timestamp_ms
      ORDER BY n.named_from_ms DESC, i.account_id
      LIMIT 1
    ) p ON true) AS profiles`, [JSON.stringify(traders.map(({ address, timestampMs }) => ({ address, timestamp_ms: timestampMs })))]);
  const people = reader && await readBlocksWith(reader.primary, reader.accountId, [...new Set(rows.flatMap((row) => row.account_id ?? []))]);
  const blocked = new Set<string>();
  const profiles = Object.fromEntries(rows.map((row) => {
    const key = traderProfileKey({ address: row.address, timestampMs: Number(row.timestamp_ms) });
    if (row.account_id && people?.has(row.account_id)) blocked.add(key);
    return [key, row.callsign && !blocked.has(key) ? { callsign: row.callsign, avatarUrl: row.avatar_url, sharesPortfolio: row.shares_portfolio === true } : null];
  }));
  return { profiles, blocked };
}

/**
 * $1..$4 one activity row by its primary key: its kind, who made it, when, and on which coin. The
 * kind is read rather than filtered on, so that a row which exists but is not a tape trade can be
 * told apart from no row at all — see `readTradeTrader`, where that difference decides the answer.
 */
const TRADE_ACTOR_SQL = `SELECT a.kind, a.actor, a.presale_id, a.coin_type, a.timestamp_ms::text AS timestamp_ms
  FROM chain_read_v1.activity a
  WHERE a.checkpoint = $1::bigint AND a.tx_slot = $2::bigint AND a.event_slot = $3::bigint AND a.part = $4::bigint`;

/**
 * $1 the fill's source id: whether this is a coin Home shows. A presale's source id is its presale id,
 * every other coin's is its own type, which is exactly what the activity row gives us, so one query
 * serves both. Naming a trade on a coin Home omits would answer a question the tape never asks, and a
 * cursor is guessable, so this is the boundary the by-cursor buy-alert reader applies too.
 *
 * Filtered on `source_id` and not on `sale_token`, because only `source_id` carries the
 * `DISTINCT ON` reference that Postgres will push into the arms of the union. On `sale_token` the
 * planner evaluates the whole set -- every presale, vault and live curve, with their joins -- and
 * filters afterwards: measured at ~19 ms against ~0.26 ms on a set of this shape, once per fill.
 * `holders.ts` filters the same way, for the same reason.
 */
const shownCoinSql = fromCatalog(() => throughViews(`SELECT 1 FROM ${homeListCoinSources()} c WHERE c.source_id = $1::text LIMIT 1`));

assertChainReadThroughViews(TRADE_ACTOR_SQL);

type TradeRow = Readonly<{ kind: string; actor: string; presale_id: string | null; coin_type: string | null; timestamp_ms: string }>;

/** The kinds the tape shows as a buy or a sell. A presale commitment or a launchpad buy is neither. */
export const TAPE_TRADE_KINDS: ReadonlySet<string> = new Set(["trade_buy", "trade_sell"]);

export type TradeTraderResult = TraderProfile | TradeTraderWithReturn | null;

/**
 * Who made one trade, for the live tape. `null` when nothing names its trader; `not_found` when the
 * reader has no row at that cursor at all.
 *
 * The trade decides both the wallet and the moment, so the naming rule is applied at the trade's own
 * time without a caller saying when that was. The row and its coin are checked first. The profile
 * and optional sale result then use the same lookups as the batch route.
 *
 * **The line between `null` and `not_found` is drawn by whether the answer can still change.** A row
 * the reader has is a settled answer, so `null` says "nobody to name here" and is worth sharing at
 * the edge. A row that is simply not there *yet* is not an answer at all: the live hint can reach a
 * tab before the replica has the row, and a shared `null` would then go on hiding that trader's name
 * from every tab for the life of the cache entry. The route kit leaves an error `no-store`, so a
 * missing row costs nothing once it lands. The by-cursor buy-alert reader draws the same line.
 *
 * **A row the tape does not show is `null`, not `not_found`.** The activity view keeps rows for hidden
 * sales and for kinds the tape never draws, and a cursor is guessable, so this must not name their
 * actor — that is the one thing worth withholding, and `null` withholds it while staying a cached,
 * settled answer. `not_found` here would be wrong twice over: it would claim a row does not exist
 * when it does, and it would invite the caller to keep asking for something that will never change.
 * Account privacy is a separate control and still applies on top of this one.
 *
 * `homeListCoinSources` is the boundary: the set for a read by coin id, which is what this is. It
 * has to be the set the *surface* shows, not a narrower one. An earlier version used the trade-feed
 * set, reasoning that under-naming is the safe direction -- but the board lists tracked-pool and
 * live-curve coins, their fills reach the tape, and a public trader on one of those would have kept a
 * short address. That is the bug this read exists to fix, so erring narrow was not safe, just wrong in
 * the other direction. Widening the coin check does not widen who may be named: `namedWalletsOfSql`
 * still decides that, at the fill's own time.
 *
 * Deliberately *not* applied here: the tiny-trade rule the buy-alert reader uses. That decides whether
 * a trade is worth a card of its own, not whether it may be named — the tape has already put the fill
 * on screen by the time anything asks who made it, so withholding the name would only leave an
 * address under a trade the viewer is looking at. Say so if you disagree.
 */
export async function readTradeTrader(db: ReadableDatabase, activityId: string, withReturn = false): Promise<TradeTraderResult> {
  const empty = withReturn ? { profile: null } : null;
  const key = activityId.split(":");
  const row = (await db.read<TradeRow>(TRADE_ACTOR_SQL, key)).rows[0];
  // Nothing at that cursor: not an answer, and the caller should be able to ask again.
  if (!row) throw new SocialRouteError("not_found");
  if (!TAPE_TRADE_KINDS.has(row.kind)) return empty;
  const coinKey = row.presale_id ?? row.coin_type;
  if (coinKey === null) return empty;
  const shown = (await db.read(shownCoinSql(), [coinKey])).rows[0];
  if (!shown) return empty;
  const trader: TraderProfileRequest = { address: row.actor, timestampMs: Number(row.timestamp_ms) };
  const [profiles, returns] = await Promise.all([
    readTraderProfiles(db, [trader]),
    withReturn && row.kind === "trade_sell" ? readSellReturns(db, [{ ...trader, position: activityId }]) : null,
  ]);
  // A shared cache keeps this answer, so it does not say whether they show their portfolio: that ends the moment they stop.
  const named = profiles[traderProfileKey(trader)], profile = named ? { callsign: named.callsign, avatarUrl: named.avatarUrl } : null;
  if (!withReturn) return profile;
  const sellReturn = returns?.[activityId];
  return sellReturn ? { profile, sellReturn } : { profile };
}
