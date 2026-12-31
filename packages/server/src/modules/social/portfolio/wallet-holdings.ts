import { liveCoinSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { chainPriceOf } from "@blast/core/modules/social/prices/keyed.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE, TEST_SUI_COIN_TYPES, createQuoteOf } from "@blast/core/modules/social/contracts/create.ts";
import { postQuantumCoinSql, verifiedTeamSql } from "@blast/server/modules/social/read-model/verified-team.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { BLAST_LAUNCH_COINS } from "../read-model/blast-launch-coins.ts";
import { atomsToUsd, atomsToUsdExact, isFreshPrice, PORTFOLIO_COIN_TYPES, type PortfolioPrice } from "@blast/core/modules/social/portfolio/read.ts";

export type WalletSync = Readonly<{ status: "ready" | "syncing" | "stale"; checkpoint: string | null; as_of_ms: number | null }>;
export type WalletHolding = Readonly<{
  coin_type: string;
  balance: string;
  name: string | null;
  symbol: string;
  decimals: number | null;
  icon_url: string | null;
  presale_id: string | null;
  launch_id?: string;
  missingCurve?: boolean;
  /** Blast checked who is behind the coin: its sale's or its curve's flag (`verifiedTeamSql`). */
  verified_team?: boolean;
  post_quantum?: string;
  price: PortfolioPrice | null;
  priceUnavailable: boolean;
}>;
export type WalletHoldings = Readonly<{ holdings: readonly WalletHolding[]; sync: WalletSync }>;

type Row = {
  owner: string; status: WalletSync["status"] | null; checkpoint: string | null; timestamp_ms: string | null;
  coin_type: string | null; balance: string | null; name?: string | null; symbol?: string | null;
  decimals: number | null; icon_url?: string | null; presale_id: string | null; usd_price: string | null; as_of_ms: string | null;
  missing_curve: boolean; price_unavailable: boolean | null; launch_id?: string | null; verified_team?: boolean | null; post_quantum?: string | null;
};

// The summary needs decimals and the presale id for valuation and basis, but
// never returns artwork, display labels or badges.
const DISPLAY_FIELDS = `coalesce(m.name,c.name) AS name, coalesce(m.symbol,c.symbol) AS symbol,
    coalesce(m.icon_url,c.icon_url) AS icon_url, c.launch_id,
    ${verifiedTeamSql("c.presale_id", "b.coin_type")} AS verified_team,
    ${postQuantumCoinSql("b.coin_type")} AS post_quantum,`;

function holdingSelect(displayFields: string): string {
  return `SELECT w.owner, s.status, s.checkpoint::text, s.timestamp_ms::text,
    b.coin_type, b.balance::text, coalesce(m.decimals,c.decimals)::int AS decimals, c.presale_id,
    ${displayFields}
    pr.usd_price::text, pr.as_of_ms::text,
    c.asset_id IS NULL AND EXISTS (SELECT FROM chain_read_v1.pools curve WHERE curve.coin_type=b.coin_type AND curve.venue='blast_curve') AS missing_curve,
    EXISTS (SELECT 1 FROM chain_read_v1.coin_unavailable WHERE coin_type = b.coin_type)
      OR (pr.coin_type IS NULL AND (b.coin_type = ANY($2::text[])
        OR (c.pool_id IS NOT NULL AND c.quote_type = ANY($2::text[])))) AS price_unavailable`;
}

/** Metadata, price and Blast-coin facts for each held coin `b`, shared by every holdings source. */
const HOLDING_DETAILS = `LEFT JOIN LATERAL (SELECT * FROM chain_read_v1.coin_metadata WHERE coin_type = b.coin_type OFFSET 0) m ON TRUE
    LEFT JOIN ${chainPriceOf("b.coin_type")} pr ON TRUE
    LEFT JOIN LATERAL (SELECT * FROM ${BLAST_LAUNCH_COINS} c WHERE c.coin_type = b.coin_type LIMIT 1) c ON TRUE`;

function walletHoldingsSql(displayFields: string): string {
  return `${holdingSelect(displayFields)}
    FROM (SELECT DISTINCT unnest((SELECT $1::text[])) AS owner) w
    LEFT JOIN chain_read_v1.wallet_sync s USING (owner)
    LEFT JOIN chain_read_v1.wallet_balances b ON b.owner = w.owner AND ${liveCoinSql("b.coin_type")}
    ${HOLDING_DETAILS}`;
}
const WALLET_HOLDINGS_SQL = walletHoldingsSql(DISPLAY_FIELDS);
const SUMMARY_HOLDINGS_SQL = walletHoldingsSql("");

/**
 * Any address's holdings of the coins the indexer counts holders for (`coin_balances`: every Blast
 * sale and curve coin, every owner). An address nobody linked has no `wallet_balances` sync, so this
 * is how a wallet page measures a basis.
 *
 * The snapshot's checkpoint is the PnL receipts' `through_checkpoint`, not the market watermark: the
 * ledger only covers a coin through that checkpoint, and the receipts trail the market. The balances
 * are current, so they stand for the receipt checkpoint only while none of the owner's rows changed
 * after it (`syncing` otherwise, until the receipts catch up). Stale past 120 s, as `wallet_sync` is.
 */
function chainHoldingsSql(boundary: string) {
  return `${holdingSelect(DISPLAY_FIELDS)}
    FROM (SELECT DISTINCT unnest((SELECT $1::text[])) AS owner) w
    CROSS JOIN (SELECT max(through_checkpoint) AS checkpoint FROM chain_read_v1.blast_pnl_receipt_coverage) ${boundary}
    LEFT JOIN chain_read_v1.checkpoint_headers h ON h.checkpoint = r.checkpoint
    CROSS JOIN LATERAL (SELECT CASE
        WHEN h.timestamp_ms IS NULL OR h.timestamp_ms < (extract(epoch FROM now()) * 1000)::bigint - 120000 THEN 'stale'
        WHEN EXISTS (SELECT 1 FROM chain_read_v1.coin_balances c WHERE c.owner = w.owner AND c.updated_checkpoint > r.checkpoint AND ${liveCoinSql("c.coin_type")}) THEN 'syncing'
        ELSE 'ready' END AS status,
      r.checkpoint, h.timestamp_ms) s
    LEFT JOIN chain_read_v1.coin_balances b ON b.owner = w.owner AND b.balance > 0 AND ${liveCoinSql("b.coin_type")}
    ${HOLDING_DETAILS}`;
}

const CHAIN_HOLDINGS_SQL = chainHoldingsSql("r");

// Pick a common cut before reading the ledger. A later change, missing header or
// lag over ten seconds keeps the normal PnL head. The receipt query independently
// proves the whole range at that exact cut, including a silent live tail.
const RECENT_HOLDINGS_SQL = chainHoldingsSql(`head CROSS JOIN LATERAL (
    SELECT coalesce((
      SELECT l.through_cp FROM chain_read_v1.wallet_route_live l
      JOIN chain_read_v1.checkpoint_headers live ON live.checkpoint = l.through_cp
      JOIN chain_read_v1.checkpoint_headers latest ON latest.checkpoint = head.checkpoint
      WHERE l.owner = decode(substr(w.owner, 3), 'hex') AND l.through_cp < head.checkpoint
        AND l.through_cp > l.floor_cp AND l.through_cp >= l.finished AND l.finished > 0
        AND live.timestamp_ms BETWEEN latest.timestamp_ms - 10000 AND latest.timestamp_ms
        AND live.timestamp_ms >= (extract(epoch FROM now()) * 1000)::bigint - 120000
        AND NOT EXISTS (SELECT FROM chain_read_v1.coin_balances c
          WHERE c.owner = w.owner AND c.updated_checkpoint > l.through_cp)
      LIMIT 1
    ), head.checkpoint) AS checkpoint OFFSET 0
  ) r`);
assertChainReadThroughViews(RECENT_HOLDINGS_SQL);
assertChainReadThroughViews(CHAIN_HOLDINGS_SQL);

/**
 * One address's balances as the fullnode reports them ($1: `[{coin_type, balance}]`, $3: the
 * owner), with the same metadata, prices and Blast-coin facts as every other holding read. This is
 * the wallet page's "what it holds": every coin, SUI and stablecoins included, current to the node.
 */
const FULLNODE_HOLDINGS_SQL = `${holdingSelect(DISPLAY_FIELDS)}
    FROM (SELECT $3::text AS owner) w
    CROSS JOIN (SELECT 'ready'::text AS status, NULL::bigint AS checkpoint, NULL::bigint AS timestamp_ms) s
    CROSS JOIN LATERAL jsonb_to_recordset($1::jsonb) AS b(coin_type text, balance numeric)
    ${HOLDING_DETAILS}
    WHERE ${liveCoinSql("b.coin_type")}`;
assertChainReadThroughViews(FULLNODE_HOLDINGS_SQL);

const DISPLAY_QUOTE_TYPES = [...Object.values(PORTFOLIO_COIN_TYPES), CREATE_TEST_SUI_QUOTE_TYPE];

/** One database snapshot, including empty and not-yet-synchronized wallets. Prices never filter holdings. */
export async function readWalletHoldings(db: ReadableDatabase, wallets: readonly string[], view: "full" | "summary" = "full"): Promise<WalletHoldings> {
  if (wallets.length === 0) return { holdings: [], sync: { status: "ready", checkpoint: null, as_of_ms: null } };
  // The InitPlan keeps wallet-array estimates stable so prepared reads reuse the indexed plan.
  // Keep metadata lookups per held coin; flattening this view scans the whole coin catalog.
  const { rows } = await db.read<Row>(view === "summary" ? SUMMARY_HOLDINGS_SQL : WALLET_HOLDINGS_SQL, [[...wallets], DISPLAY_QUOTE_TYPES]);
  return holdingsOf(rows);
}

/** `readWalletHoldings` for addresses no account linked: the indexer's holder balances (`CHAIN_HOLDINGS_SQL`). */
export async function readChainHoldings(db: ReadableDatabase, wallets: readonly string[]): Promise<WalletHoldings> {
  if (wallets.length === 0) return { holdings: [], sync: { status: "ready", checkpoint: null, as_of_ms: null } };
  const { rows } = await db.read<Row>(CHAIN_HOLDINGS_SQL, [[...wallets], DISPLAY_QUOTE_TYPES]);
  return holdingsOf(rows);
}

export async function readRecentHoldings(db: ReadableDatabase, address: string) {
  try {
    const { rows } = await db.read<Row>(RECENT_HOLDINGS_SQL, [[address], DISPLAY_QUOTE_TYPES]);
    return holdingsOf(rows);
  } catch (error) {
    // Missing relation, column or grant during rollout. Do not retry load errors.
    if (!(error instanceof Error && "code" in error && ["42P01", "42703", "42501"].includes(String(error.code)))) throw error;
    return readChainHoldings(db, [address]);
  }
}

/**
 * At most this many coin types are valued per address, so an address airdropped thousands of spam
 * coins costs one bounded read. SUI and USDC are always kept, and before the rest the coins of Blast the index knows it for:
 * a page that has one's profit and not its balance would read as if all of it were sold.
 */
const FULLNODE_HOLDINGS_LIMIT = 250;

/**
 * `balances` (atoms by coin type, from the fullnode) as holdings. Zero balances are left out, and so
 * is a coin with no price that Blast did not launch: an airdropped spam coin's name is often a link.
 */
export async function readFullnodeHoldings(db: ReadableDatabase, owner: string, balances: ReadonlyMap<string, bigint>, known: ReadonlySet<string> = new Set()): Promise<readonly WalletHolding[]> {
  const place = (type: string) => type === PORTFOLIO_COIN_TYPES.sui || type === PORTFOLIO_COIN_TYPES.usdc ? 0 : known.has(type) ? 1 : 2;
  const held = [...balances].filter(([, atoms]) => atoms > 0n).sort(([a], [b]) => place(a) - place(b)).slice(0, FULLNODE_HOLDINGS_LIMIT)
    .map(([coin_type, atoms]) => ({ coin_type, balance: atoms.toString() }));
  if (held.length === 0) return [];
  const { rows } = await db.read<Row>(FULLNODE_HOLDINGS_SQL, [JSON.stringify(held), DISPLAY_QUOTE_TYPES, owner]);
  return holdingsOf(rows).holdings.filter((coin) => coin.price !== null || coin.presale_id !== null || coin.launch_id !== undefined);
}

function holdingsOf(rows: readonly Row[]): WalletHoldings {
  const holdings = new Map<string, WalletHolding>();
  for (const row of rows) {
    if (!row.coin_type || !row.balance) continue;
    const balance = (BigInt(holdings.get(row.coin_type)?.balance ?? "0") + BigInt(row.balance)).toString();
    const testSui = TEST_SUI_COIN_TYPES.includes(row.coin_type);
    holdings.set(row.coin_type, {
      ...(row.missing_curve ? { missingCurve: true } : {}),
      coin_type: row.coin_type, balance, name: row.name ?? null, symbol: row.symbol ?? row.coin_type.split("<", 1)[0]?.split("::").at(-1) ?? row.coin_type,
      decimals: row.decimals ?? createQuoteOf(row.coin_type)?.decimals ?? null, icon_url: row.icon_url ?? null, presale_id: row.presale_id, ...(row.launch_id ? { launch_id: row.launch_id } : {}), ...(row.verified_team === true ? { verified_team: true } : {}), ...(row.post_quantum ? { post_quantum: row.post_quantum } : {}),
      price: testSui || row.usd_price === null || row.as_of_ms === null ? null : { usd_price: row.usd_price, as_of_ms: Number(row.as_of_ms) },
      priceUnavailable: !testSui && row.price_unavailable === true,
    });
  }
  return { holdings: [...holdings.values()], sync: walletSync(rows) };
}

/**
 * The leaderboard shows only Blast coins (`traderHoldingsOf`: a presale id or
 * launch id), so its batch sends icons for those alone. Icons can be whole
 * base64 images, and the other coins' icons were most of the replica's
 * network transfer. This must keep tracking that filter. The single-wallet
 * read above feeds the profile page, which shows every coin's icon: keep
 * `WALLET_HOLDINGS_SQL` itself unchanged.
 */
const LEADERBOARD_HOLDINGS_SQL = WALLET_HOLDINGS_SQL.replace(
  "coalesce(m.icon_url,c.icon_url) AS icon_url",
  "CASE WHEN c.presale_id IS NOT NULL OR c.launch_id IS NOT NULL THEN coalesce(m.icon_url,c.icon_url) END AS icon_url",
).replace("$1::text[]", "selected.addresses");

/** Bounded callers (Home uses four accounts) avoid one holdings round trip per account. */
export async function readWalletHoldingsBatch(db: ReadableDatabase, accounts: ReadonlyMap<string, readonly string[]>): Promise<ReadonlyMap<string, WalletHoldings>> {
  const result = new Map<string, WalletHoldings>();
  if (accounts.size === 0) return result;
  const { rows } = await db.read<Row & { account_id: string }>(
    `SELECT selected.account_id, holding.*
     FROM jsonb_to_recordset($1::jsonb) AS selected(account_id text, addresses text[])
     CROSS JOIN LATERAL (${LEADERBOARD_HOLDINGS_SQL}) holding`,
    [JSON.stringify([...accounts].map(([account_id, addresses]) => ({ account_id, addresses }))), DISPLAY_QUOTE_TYPES],
  );
  const grouped = new Map<string, Row[]>([...accounts.keys()].map((id) => [id, []]));
  for (const row of rows) grouped.get(row.account_id)!.push(row);
  for (const [id, values] of grouped) result.set(id, holdingsOf(values));
  return result;
}

function walletSync(rows: readonly Row[]): WalletSync {
  let status: WalletSync["status"] = "ready";
  let checkpoint: bigint | null = null;
  let asOf: number | null = null;
  for (const row of rows) {
    if (row.status === "stale") status = "stale";
    else if (row.status !== "ready" && status !== "stale") status = "syncing";
    if (row.checkpoint !== null) {
      const at = BigInt(row.checkpoint);
      if (checkpoint === null || at < checkpoint) checkpoint = at;
    }
    if (row.timestamp_ms !== null) asOf = Math.min(asOf ?? Infinity, Number(row.timestamp_ms));
  }
  return { status, checkpoint: status === "ready" ? checkpoint?.toString() ?? null : null, as_of_ms: asOf };
}

export function walletHoldingValue(holding: WalletHolding, nowMs: number): string | null {
  if (holding.balance === "0" || TEST_SUI_COIN_TYPES.includes(holding.coin_type)) return "0.00";
  if (holding.priceUnavailable) return null;
  if (holding.price === null) return null;
  return holding.decimals !== null && isFreshPrice(holding.price, nowMs)
    ? atomsToUsd(holding.balance, holding.decimals, holding.price.usd_price) : null;
}

/** Display precision is separate from the cents used by totals and cost-basis calculations. */
export function walletHoldingExactValue(holding: WalletHolding, nowMs: number): string | null {
  if (holding.balance === "0" || TEST_SUI_COIN_TYPES.includes(holding.coin_type)) return "0";
  if (holding.priceUnavailable || holding.price === null || holding.decimals === null || !isFreshPrice(holding.price, nowMs)) return null;
  return atomsToUsdExact(holding.balance, holding.decimals, holding.price.usd_price);
}

/** The old cash fields remain a partition of the same wallet snapshot, never a second chain read. */
export function walletCash(wallet: WalletHoldings): { sui: string; usdc: string } | null {
  if (wallet.sync.status !== "ready") return null;
  const balances = new Map(wallet.holdings.map((holding) => [holding.coin_type, holding.balance]));
  return { sui: balances.get(PORTFOLIO_COIN_TYPES.sui) ?? "0", usdc: balances.get(PORTFOLIO_COIN_TYPES.usdc) ?? "0" };
}
