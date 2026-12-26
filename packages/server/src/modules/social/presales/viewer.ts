import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { exactAtoms, exactDecimal, fixedExact, multiplyExact } from "@blast/core/lib/exact-amount.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  PRESALE_VIEWER_MAX_IDS,
  type PresaleListStatus,
  type SocialPresaleFollowedBacker,
  type SocialPresaleViewerEntry,
  type SocialPresaleViewerResponse,
} from "@blast/core/modules/social/contracts/presales.ts";
import {
  PERSON_COLUMNS,
  Params,
  firstCommitSql,
  identityJoinSql,
  latestThesisSql,
  linksOfAccountsSql,
  personOf,
  quoteAtParSql,
  quoteUsdSql,
  soleOwnerSql,
  usdSql,
  type PersonColumns,
} from "@blast/core/modules/social/presales/sql.ts";
import { readSummaries, statusFilterSql, summaryOf } from "@blast/server/modules/social/presales/summary.ts";
import { SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { parQuoteTypes } from "@blast/core/modules/social/contracts/create.ts";

const MAX_FOLLOWED_PER_SALE = 100;
const MAX_COMMITS = 20;

/** A row of `followedSql`: every column but `followed_count` is null on its one row when nothing matched. */
type FollowedRow = PersonColumns & Readonly<{
  followed_count: number;
  presale_id: string | null;
  /** How many followed accounts backed the sale, also those past `MAX_FOLLOWED_PER_SALE`. */
  backers: number;
  account_id: string;
  commitment_atoms: string;
  last_commit_ms: string;
  why: string | null;
  commits: [string, string | null, string][];
}>;

type MatchedRow = FollowedRow & Readonly<{ presale_id: string }>;

type PricedFollowedRow = MatchedRow & Readonly<{ commitment_usd: string | null }>;

type MineRow = Readonly<{
  presale_id: string;
  commitment_usd: string | null;
  commitment_atoms: string;
  claimed: boolean;
  refund_usd: string | null;
  refund_atoms: string;
  claimable_tokens: string | null;
  claimed_tokens: string;
  claim_wallet_claimed: boolean;
  claim_wallet_commitment_atoms: string;
  claim_wallet_participated: boolean;
  buyer_vesting: NonNullable<SocialPresaleViewerEntry["mine"]>["buyer_vesting"];
  commits: [string, string | null, string][];
}>;

/**
 * Read each wallet's newest commits by its activity index before taking the sale-wide limit.
 * `usd` is each commit's dollars as text, an expression over the commit `a`.
 */
function recentCommitsSql(wallets: string, presale: string, usd: string): string {
  return `(SELECT COALESCE(json_agg(json_build_array(c.timestamp_ms::text, c.usd, c.atoms) ORDER BY c.timestamp_ms), '[]'::json)
    FROM (
      SELECT a.timestamp_ms, ${usd} AS usd, a.quote_amount::text AS atoms
      FROM unnest(${wallets}) AS w(wallet)
      CROSS JOIN LATERAL (
        SELECT a.timestamp_ms, a.quote_amount, a.usd_value
        FROM chain_read_v1.activity a
        WHERE a.actor = w.wallet AND a.presale_id = ${presale} AND a.kind = 'presale_commit'
        ORDER BY a.timestamp_ms DESC LIMIT ${MAX_COMMITS}
      ) a
      ORDER BY a.timestamp_ms DESC LIMIT ${MAX_COMMITS}
    ) c)`;
}

/**
 * The positions of the accounts `viewer` follows in `presales` (a text[]
 * placeholder), per presale and account, named by the position rule: each
 * wallet counts only when its account is public and shared both the account
 * and the wallet link no later than that wallet's first commit to the sale.
 *
 * Each step reads only what the one before kept: the sharing accounts' links,
 * the positions those wallets hold in these sales, and only for these the
 * wallet's one owner and its first commit. So a followed account without such a
 * position costs its link alone. People, theses and commits are read last, for the sales
 * and the backers `entries` can show (ties at either limit all come, and it cuts them).
 *
 * Unpriced: `priceFollowed` adds the dollars from each sale's quote, so the
 * statement plans no price view. One row carries only `followed_count` when no position matches.
 */
function followedSql(params: Params, viewer: string, presales: string): string {
  return `SELECT * FROM (
    WITH followed AS MATERIALIZED (
      SELECT ARRAY(SELECT f.target_id::uuid FROM social_follows f
        WHERE f.follower_account_id = ${params.add(viewer)}::uuid AND f.target_kind = 'account') AS ids
    ), sharing AS MATERIALIZED (
      SELECT ARRAY(SELECT a.account_id FROM social_accounts a
        WHERE a.account_id = ANY(followed.ids) AND a.privacy = 'public' AND a.sharing_since IS NOT NULL) AS ids
      FROM followed
    ), held AS MATERIALIZED (
      SELECT pp.presale_id, pp.wallet, pp.commitment, pp.last_commit_ms, link.account_id, link.linked_at
      FROM (SELECT mine.account_id, mine.address, min(mine.linked_at) AS linked_at
        FROM sharing CROSS JOIN LATERAL (${linksOfAccountsSql("sharing.ids")}) mine
        GROUP BY mine.account_id, mine.address) link
      JOIN chain_read_v1.presale_positions pp ON pp.wallet = link.address
      WHERE pp.presale_id = ANY(${presales}::text[])
    ), owned AS MATERIALIZED (
      SELECT h.wallet, account.account_id, extract(epoch FROM greatest(account.sharing_since, h.linked_at)) * 1000 AS shared_ms
      FROM (SELECT DISTINCT wallet, account_id, linked_at FROM held WHERE linked_at IS NOT NULL) h
      JOIN social_accounts account ON account.account_id = h.account_id
      WHERE ${soleOwnerSql("h.wallet", "h.account_id")}
    ), backed AS MATERIALIZED (
      SELECT h.presale_id, h.account_id, sum(h.commitment) AS commitment, max(h.last_commit_ms) AS last_commit_ms, array_agg(h.wallet) AS wallets,
        rank() OVER (PARTITION BY h.presale_id ORDER BY sum(h.commitment) DESC) AS place
      FROM held h JOIN owned o ON o.wallet = h.wallet AND o.account_id = h.account_id
      WHERE o.shared_ms <= ${firstCommitSql("h.wallet", "h.presale_id")}
      GROUP BY h.presale_id, h.account_id
    ), sales AS MATERIALIZED (
      SELECT presale_id, count(*)::int AS backers, rank() OVER (ORDER BY count(*) DESC) AS place FROM backed GROUP BY presale_id
    )
    SELECT cardinality(followed.ids) AS followed_count, g.presale_id, g.backers, g.account_id::text AS account_id, ${PERSON_COLUMNS},
      g.commitment::text AS commitment_atoms,
      g.last_commit_ms::text AS last_commit_ms,
      ${latestThesisSql("g.presale_id", "g.account_id")} AS why,
      ${recentCommitsSql("g.wallets", "g.presale_id", "round(a.usd_value, 2)::text")} AS commits
    FROM followed
    LEFT JOIN (SELECT backed.*, sales.backers FROM backed JOIN sales ON sales.presale_id = backed.presale_id
      WHERE sales.place <= ${PRESALE_VIEWER_MAX_IDS} AND backed.place <= ${MAX_FOLLOWED_PER_SALE}) g ON TRUE
    ${identityJoinSql("g.account_id")}
  ) read`;
}

/** What prices a sale's quote atoms: its decimals, whether it is a one-dollar quote, and USD per whole quote coin (null without a price). */
type SaleQuote = Readonly<{ quote_decimals: number; stable: boolean; quote_usd: string | null }>;

/**
 * A read shared by every viewer: `publicRead` coalesces it and keeps it
 * `cacheMs`, the same as the public presale pages' cache life.
 */
export type SharedRead = <T>(key: string, load: () => Promise<T>, cacheMs: number) => Promise<T>;

/** Without a shared cache, each call reads for itself. */
const uncached: SharedRead = (_key, load) => load();

/** The public presale pages' cache life: viewer reads see sale prices and the sales shown no older than those pages. */
const SHARED_CACHE_MS = 10_000;

type SaleQuoteRow = SaleQuote & Readonly<{ presale_id: string }>;

/** The quote of every shown sale (or of `only`), each priced once. */
function saleQuotesSql(params: Params, only?: readonly string[]): string {
  const parQuotes = params.add(parQuoteTypes());
  return `SELECT p.presale_id, p.quote_decimals::int AS quote_decimals, ${quoteAtParSql(parQuotes)} AS stable,
      ${quoteUsdSql(parQuotes)}::text AS quote_usd
    FROM ${SHOWN_PRESALES} p
    LEFT JOIN ${displayPriceOf("p.quote_type")} qp ON TRUE${only ? `
    WHERE p.presale_id = ANY(${params.add(only)}::text[])` : ""}`;
}

/**
 * The quotes of `needed`: every shown sale's from one read for all viewers per
 * cache life, and any sale shown after that read from a direct read, so a
 * followed position is never dropped for a stale shared entry.
 */
async function readSaleQuotes(db: ReadableDatabase, publicRead: SharedRead, needed: readonly string[]): Promise<Map<string, SaleQuote>> {
  const read = async (only?: readonly string[]) => {
    const params = new Params();
    return (await db.read<SaleQuoteRow>(saleQuotesSql(params, only), params.values)).rows;
  };
  const quotes = new Map((await publicRead("viewer:sale-quotes", () => read(), SHARED_CACHE_MS)).map((row) => [row.presale_id, row]));
  const missing = [...new Set(needed)].filter((id) => !quotes.has(id));
  if (missing.length) {
    for (const row of await read(missing)) quotes.set(row.presale_id, row);
  }
  return quotes;
}

/** `atoms` at `usdPerCoin` to the cent, half away from zero: Postgres `round(atoms / 10^decimals * usd, 2)::text`. */
function usdOf(atoms: string, decimals: number, usdPerCoin: string | null): string | null {
  const amount = exactAtoms(atoms, decimals);
  const price = exactDecimal(usdPerCoin);
  return amount && price ? fixedExact(multiplyExact(amount, price), 2) : null;
}

/**
 * The followed rows of the sales in `quotes`, with dollars from each sale's
 * quote: the total at its price, and a one-dollar quote's commits at par (a
 * priced quote's commits keep the dollars indexed with them).
 */
function priceFollowed(rows: readonly MatchedRow[], quotes: ReadonlyMap<string, SaleQuote>): PricedFollowedRow[] {
  return rows.flatMap((row) => {
    const quote = quotes.get(row.presale_id);
    if (!quote) return [];
    return [{
      ...row,
      commitment_usd: usdOf(row.commitment_atoms, quote.quote_decimals, quote.quote_usd),
      commits: row.commits.map(([t, usd, atoms]): [string, string | null, string] =>
        [t, quote.stable ? usdOf(atoms, quote.quote_decimals, "1") : usd, atoms]),
    }];
  });
}

/** Reads the followed rows over `database` and records how many accounts the viewer follows and how many rows came back. */
async function readFollowed(database: ReadableDatabase, viewerAccountId: string, presaleIds: readonly string[], scope: "ids" | "status"): Promise<MatchedRow[]> {
  const params = new Params();
  const presales = params.add(presaleIds);
  const { rows } = await database.read<FollowedRow>(followedSql(params, viewerAccountId, presales), params.values);
  const followed = rows.filter((row): row is MatchedRow => row.presale_id !== null);
  recordMetric("social.presales.follow", { outcome: "ok", scope, followed: rows[0]?.followed_count ?? 0, rows: followed.length });
  return followed;
}

/** The caller's own positions in `presales` over `addresses` (text[] placeholders). */
function mineSql(params: Params, addresses: string, presales: string, claimWallet: string | null): string {
  const parQuotes = params.add(parQuoteTypes());
  const wallet = params.add(claimWallet);
  return `SELECT pp.presale_id,
      ${usdSql("sum(pp.commitment)", parQuotes)} AS commitment_usd,
      sum(pp.commitment)::text AS commitment_atoms,
      COALESCE(max(pp.commitment) FILTER (WHERE pp.wallet = ${wallet}), 0)::text AS claim_wallet_commitment_atoms,
      bool_and(pp.claim_digest IS NOT NULL) AS claimed,
      ${usdSql("sum(COALESCE(pp.claimed_quote_refund, 0))", parQuotes)} AS refund_usd,
      sum(COALESCE(pp.claimed_quote_refund, 0))::text AS refund_atoms,
      max(CASE WHEN pp.wallet = ${wallet} THEN CASE WHEN pp.claim_digest IS NULL THEN pp.claimable_tokens ELSE 0 END END)::text AS claimable_tokens,
      sum(COALESCE(pp.claimed_tokens, 0))::text AS claimed_tokens,
      COALESCE(bool_or(pp.wallet = ${wallet}), false) AS claim_wallet_participated,
      COALESCE(bool_or(pp.wallet = ${wallet} AND pp.claim_digest IS NOT NULL), false) AS claim_wallet_claimed,
      (jsonb_agg(jsonb_build_object('schedule_id', v.schedule_id, 'beneficiary', v.beneficiary,
        'total', v.total::text, 'claimed', v.claimed::text, 'remaining', (v.total - v.claimed)::text))
        FILTER (WHERE pp.wallet = ${wallet} AND v.schedule_id IS NOT NULL))->0 AS buyer_vesting,
      ${recentCommitsSql(`${addresses}::text[]`, "pp.presale_id",
        `round(CASE WHEN ${quoteAtParSql(parQuotes)} THEN a.quote_amount / (10::numeric ^ p.quote_decimals) ELSE a.usd_value END, 2)::text`)} AS commits
    FROM chain_read_v1.presale_positions pp
    JOIN ${SHOWN_PRESALES} p ON p.presale_id = pp.presale_id
    LEFT JOIN chain_read_v1.vesting_schedules v ON v.schedule_id = pp.claim_vesting_id
      AND v.presale_id = pp.presale_id AND v.beneficiary = pp.wallet AND v.share = 'participant' AND v.asset = 'sale_token'
    LEFT JOIN ${displayPriceOf("p.quote_type")} qp ON TRUE
    WHERE pp.wallet = ANY(${addresses}::text[]) AND pp.presale_id = ANY(${presales}::text[])
    GROUP BY pp.presale_id, p.quote_decimals, p.quote_type, qp.usd_price`;
}

/** Dollars summed to the cent; unknown when any part is (a SUI commitment without a SUI price): never a smaller total. */
const sumUsd = (values: readonly (string | null)[]): string | null =>
  values.some((value) => value === null) ? null : values.reduce((sum, value) => sum + Number(value), 0).toFixed(2);

/** Quote atoms of one sale summed exactly (one sale, one unit). */
const sumAtoms = (values: readonly string[]) => values.reduce((sum, value) => sum + BigInt(value), 0n).toString();

function entries(followed: readonly PricedFollowedRow[], mine: readonly MineRow[], presaleIds: readonly string[], includeCommitFields = false) {
  const presales: Record<string, SocialPresaleViewerEntry> = {};
  const ownByPresale = new Map<string, MineRow>();
  for (const row of mine) if (!ownByPresale.has(row.presale_id)) ownByPresale.set(row.presale_id, row);
  for (const id of presaleIds) {
    const rows = followed
      .filter((row) => row.presale_id === id)
      .map((row): SocialPresaleFollowedBacker => ({
        account: personOf(row)!,
        commitment_usd: row.commitment_usd,
        commitment_atoms: row.commitment_atoms,
        last_commit_ms: Number(row.last_commit_ms),
        why: row.why,
        commits: row.commits.map(([t, usd, atoms]) => [Number(t), usd, atoms] as const).reverse(),
      }))
      .filter((row) => row.account)
      // Largest first in the sale's own atoms: one sale, one unit, and a SUI sale without a price still orders.
      .sort((a, b) => {
        const left = BigInt(a.commitment_atoms);
        const right = BigInt(b.commitment_atoms);
        return left === right ? a.account.callsign.localeCompare(b.account.callsign) : left < right ? 1 : -1;
      })
      .slice(0, MAX_FOLLOWED_PER_SALE);
    const own = ownByPresale.get(id);
    presales[id] = {
      following: rows,
      following_total_usd: sumUsd(rows.map((row) => row.commitment_usd)),
      following_total_atoms: sumAtoms(rows.map((row) => row.commitment_atoms)),
      mine: own
        ? {
          commitment_usd: own.commitment_usd,
          commitment_atoms: own.commitment_atoms,
          commits: own.commits.map(([t, usd, atoms]) => [Number(t), usd, atoms] as const).reverse(),
          claimed: own.claimed,
          refund_usd: own.refund_usd,
          refund_atoms: own.refund_atoms,
          claimable_tokens: own.claimable_tokens,
          claimed_tokens: own.claimed_tokens,
          claim_wallet_claimed: own.claim_wallet_claimed,
          ...(includeCommitFields ? { claim_wallet_commitment_atoms: own.claim_wallet_commitment_atoms } : {}),
          claim_wallet_participated: own.claim_wallet_participated,
          buyer_vesting: own.buyer_vesting,
        }
        : null,
    };
  }
  return presales;
}

/**
 * The caller's view of `presaleIds`: the accounts they follow that backed each
 * (named only) and their own position over `ownAddresses`.
 */
export async function readViewerPresales(
  db: ReadableDatabase,
  viewerAccountId: string,
  ownAddresses: readonly string[],
  presaleIds: readonly string[],
  claimWallet: string | null = ownAddresses.length === 1 ? ownAddresses[0]! : null,
  includeCommitFields = false,
  optionalFollowing?: Readonly<{ database: ReadableDatabase; onUnavailable: () => void }>,
  publicRead: SharedRead = uncached,
): Promise<SocialPresaleViewerResponse> {
  const ids = [...new Set(presaleIds)];
  const mineParams = new Params();
  const addresses = mineParams.add([...new Set(ownAddresses)]);
  const presales = mineParams.add(ids);
  const [mine, followed] = await Promise.all([
    ownAddresses.length ? db.read<MineRow>(mineSql(mineParams, addresses, presales, claimWallet), mineParams.values) : null,
    // Quotes are read only to price followed rows; their failure recovers like the follow read's.
    readFollowed(optionalFollowing?.database ?? db, viewerAccountId, ids, "ids")
      .then(async (rows) => rows.length ? priceFollowed(rows, await readSaleQuotes(db, publicRead, rows.map((row) => row.presale_id))) : [])
      .catch((error: unknown) => {
        if (!optionalFollowing) throw error;
        optionalFollowing.onUnavailable();
        return [];
      }),
  ]);
  return { presales: entries(followed, mine?.rows ?? [], ids, includeCommitFields), rows: null };
}

/**
 * "Backed by people you follow": the presales of `status` that accounts the
 * caller follows backed (named), most such accounts first, then most raised;
 * at most `PRESALE_VIEWER_MAX_IDS`, with their rows and the caller's view.
 */
export async function readViewerBackedPresales(
  db: ReadableDatabase,
  viewerAccountId: string,
  ownAddresses: readonly string[],
  status: PresaleListStatus,
  nowMs: number,
  claimWallet: string | null = ownAddresses.length === 1 ? ownAddresses[0]! : null,
  followingDatabase: ReadableDatabase = db,
  publicRead: SharedRead = uncached,
): Promise<SocialPresaleViewerResponse> {
  // A stale id list only delays a sale joining or leaving `status` by the cache life, as on the public lists:
  // the entries shown are priced from fresh summaries, so none drops a position or reads zero for it.
  const inStatus = await publicRead(`viewer:status-ids:${status}`, async () => {
    const params = new Params();
    const scope = statusFilterSql(status, () => `${params.add(nowMs)}::bigint`);
    const { rows } = await db.read<Readonly<{ presale_id: string }>>(`SELECT p.presale_id FROM ${SHOWN_PRESALES} p WHERE ${scope}`, params.values);
    return rows.map((row) => row.presale_id);
  }, SHARED_CACHE_MS);
  const followed = await readFollowed(followingDatabase, viewerAccountId, inStatus, "status");
  const counts = new Map(followed.map((row) => [row.presale_id, row.backers]));
  const summaries = await readSummaries(db, [...counts.keys()]);
  const ordered = summaries
    .sort((a, b) =>
      (counts.get(b.presale_id) ?? 0) - (counts.get(a.presale_id) ?? 0) ||
      Number(b.raised_usd ?? 0) - Number(a.raised_usd ?? 0) ||
      a.presale_id.localeCompare(b.presale_id))
    .slice(0, PRESALE_VIEWER_MAX_IDS);
  const ids = ordered.map((row) => row.presale_id);
  const mineParams = new Params();
  const addresses = mineParams.add([...new Set(ownAddresses)]);
  const presales = mineParams.add(ids);
  const mine = ownAddresses.length && ids.length
    ? await db.read<MineRow>(mineSql(mineParams, addresses, presales, claimWallet), mineParams.values)
    : null;
  const quoteOf = new Map(ordered.map((row) => [row.presale_id, row]));
  return {
    presales: entries(priceFollowed(followed, quoteOf), mine?.rows ?? [], ids),
    rows: ordered.map((row) => summaryOf(row, nowMs)),
  };
}

type MineIdRow = Readonly<{ presale_id: string }>;

/**
 * "Your presales": every sale the caller's wallets committed to, newest
 * commit first (at most `PRESALE_VIEWER_MAX_IDS`), with their rows and the
 * caller's position in each.
 */
export async function readViewerOwnPresales(
  db: ReadableDatabase,
  ownAddresses: readonly string[],
  nowMs: number,
  claimWallet: string | null = ownAddresses.length === 1 ? ownAddresses[0]! : null,
): Promise<SocialPresaleViewerResponse> {
  if (ownAddresses.length === 0) return { presales: {}, rows: [] };
  const { rows: idRows } = await db.read<MineIdRow>(
    `SELECT pp.presale_id FROM chain_read_v1.presale_positions pp
     WHERE pp.wallet = ANY($1::text[])
     GROUP BY pp.presale_id
     ORDER BY max(pp.last_commit_ms) DESC NULLS LAST, pp.presale_id
     LIMIT $2`,
    [[...ownAddresses], PRESALE_VIEWER_MAX_IDS],
  );
  const ids = idRows.map((row) => row.presale_id);
  if (ids.length === 0) return { presales: {}, rows: [] };
  const params = new Params();
  const addresses = params.add([...new Set(ownAddresses)]);
  const presales = params.add(ids);
  const [summaries, mine] = await Promise.all([
    readSummaries(db, ids),
    db.read<MineRow>(mineSql(params, addresses, presales, claimWallet), params.values),
  ]);
  const order = new Map(ids.map((id, index) => [id, index]));
  return {
    presales: entries([], mine.rows, ids),
    rows: summaries.sort((a, b) => (order.get(a.presale_id) ?? 0) - (order.get(b.presale_id) ?? 0)).map((row) => summaryOf(row, nowMs)),
  };
}
