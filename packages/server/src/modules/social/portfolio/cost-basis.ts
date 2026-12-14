import { recordMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { NO_COST_BASIS, type CostBasisFigures } from "@blast/core/modules/social/contracts/portfolio.ts";
import { SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { atomsToUsd, isFreshPrice, type PortfolioPrice } from "@blast/core/modules/social/portfolio/read.ts";

/**
 * What an account paid for each Blast coin it holds, and the P&L that
 * answers. One rule for every surface — the panel's P&L, the dock's chips,
 * the wallet's Positions table, the gold card and the profile's calls.
 * Contract and AC-1–AC-6: docs/product/social-feed/tickets/R3-32.md.
 *
 * **The source is the chain's activity log**, `chain_read_v1.activity`
 * from blast-infra, read for the account's wallets: its
 * `presale_commit` and `presale_claim` rows and its `trade_buy` and
 * `trade_sell` rows, the last two for every trade of a Blast coin — a
 * presale's sale coin or a bonding curve's — on any venue or route, in Blast
 * or not. The web's own trade log (`social_transactions`,
 * `social_swap_intents`) is not a source: it holds only trades sent through
 * Blast, at quoted amounts and USD at submission, while the balance the basis
 * is measured against (`chain_read_v1.coin_balances`) is the indexer's, so a
 * basis taken from the same indexer agrees with what is held at the same
 * checkpoint. A Blast trade the indexer has not reached yet is shown pending
 * by the transaction log and API response, and joins the basis when its row lands
 * (the `activity` hint names it).
 *
 * **A position is a coin.** The book is keyed by the coin, so a
 * bonding-curve coin — what Blast launches now, with no presale at all — is
 * accounted for like any other; before this it was keyed by the presale, and
 * a curve coin could never have a cost (R3-32). A row that names a presale is
 * keyed by the coin that presale delivers, so its commit, its claim and later
 * trades of the coin are one position. The presale name is kept on the row:
 * it is what pairs a claim with the commitments that paid for it, and what a
 * position on screen is keyed by, so the book answers either name
 * (`coinBasisFigures`).
 *
 * **Average cost.** Acquisitions add their USD at event time: a presale claim
 * adds the share of the wallet's commitments that bought the tokens it
 * claimed (`commitments' USD × (committed − refunded) / committed`, the
 * commitments priced as blast-infra prices them), a `trade_buy` its
 * `usd_value` (what was paid). A `trade_sell` takes away
 * `sold / held × basis`, leaving the per-token average unchanged; the
 * realised part (`proceeds − that cost`) is kept apart. Tokens that arrived
 * with no priced acquisition — a transfer in, an airdrop, a reward, a vesting
 * claim, an unpriced commitment or trade — have no cost, so the basis is
 * then **incomplete** (`basis_complete: false`) and no P&L or multiple is
 * given. Tokens that left without a trade (a transfer out, a liquidity
 * deposit) leave at the average cost.
 *
 * **Exact.** Atoms are integers, USD is an integer of 10⁻¹⁸ dollars
 * (blast-infra's own `usd_value` precision), and every step is integer
 * arithmetic. The only roundings are a claim's or a sell's pro-rata share
 * (half up at 10⁻¹⁸), and the answer's: cents half up, the multiple half up
 * at four places. No intermediate price is rounded.
 */

/** The activity kinds the basis reads, in the order the log can hold them. */
export const COST_BASIS_KINDS = ["presale_commit", "presale_claim", "trade_buy", "trade_sell", "trade_unresolved"] as const;
export type CostBasisKind = (typeof COST_BASIS_KINDS)[number] | "pnl_opening_balance" | "pnl_opening_commitment"
  | "pnl_transfer_in" | "pnl_transfer_out" | "pnl_unordered_balance";

/**
 * The most activity rows read per wallet (the oldest first). A wallet with
 * more makes every basis of its account unknown rather than wrong: the read
 * stays bounded for a bot, and launch scale's heaviest account (2,000 rows)
 * is far below it.
 */
export const COST_BASIS_ROWS_PER_WALLET = 10_000;

/** One activity row as the basis reads it: amounts are atoms and USD as `numeric` text. */
export type CostBasisRow = Readonly<{
  /** False for a known incomplete flow, null for a raw synthetic trade with no classification. */
  accounting_complete?: boolean | null;
  kind: CostBasisKind;
  timestamp_ms?: string;
  pnl_cost_unknown?: boolean;
  /**
   * The position the row belongs to, and the book's key: the coin on this
   * ledger (a presale row takes the coin that sale delivers), the launch's
   * asset id on the PnL ledger (`pnl-ledger.ts`, which unifies a coin with the
   * presale it came from), the sale itself on a read already kept to one sale
   * (`holders.ts`) — the same position under whichever name its reader uses,
   * and `coinBasisFigures` answers either.
   */
  asset_id: string;
  /** The presale a commit and the claim it pays belong to; null for a coin that never had one. */
  presale_id: string | null;
  actor: string;
  quote_amount: string;
  coin_amount: string | null;
  quote_refund: string | null;
  usd_value: string | null;
}>;

/** The account's rows in chain order, and whether some wallet had more than the read takes. */
export type CostBasisLedger = Readonly<{ rows: readonly CostBasisRow[]; truncated: boolean;
  observation?: Readonly<{ checkpoint: string; as_of_ms: number }>;
  uncoveredAssets?: ReadonlySet<string>; heldAssets?: readonly string[];
}>;

/**
 * Chain PnL's completeness flag for the ledger row `r`, and the join that reads it: false for an unresolved trade or a
 * balance-derived one that shares its transaction with an opposite curve trade, null for a balance-derived one chain
 * PnL has not classified. Either makes the position's figures unknown (`isAccounted`).
 */
export const ACCOUNTING_COMPLETE_SQL = `CASE WHEN r.kind = 'trade_unresolved' THEN false
      WHEN r.kind IN ('trade_buy', 'trade_sell') AND r.event_slot = 4294967295
        THEN flow.accounting_complete
      ELSE true END`;
export const ACCOUNTING_FLOW_JOIN_SQL = `LEFT JOIN LATERAL (
    SELECT p.accounting_complete FROM chain_read_v1.blast_pnl_activity p
    WHERE r.kind IN ('trade_buy', 'trade_sell') AND r.event_slot = 4294967295
      AND p.kind = r.kind AND p.checkpoint = r.checkpoint AND p.tx_slot = r.tx_slot
      AND p.event_slot = r.event_slot AND p.part = r.part
    LIMIT 1
  ) flow ON true`;

/** Whether the row can establish a basis; a ledger that does not read the flag (undefined) takes every row. */
export function isAccounted(row: CostBasisRow): boolean {
  return row.accounting_complete !== false && row.accounting_complete !== null;
}

/**
 * Each wallet's oldest rows of the four kinds, in chain order: a backward
 * scan of blast-infra's `(actor, timestamp_ms DESC)` index per wallet,
 * stopped at the cap, so an account's read is bounded by its wallets. Only a
 * coin Blast launched is read: a row naming a sale is read when that sale is
 * shown (a hidden sale's rows stay out, T-043), and a row naming no sale when
 * its coin has a Blast curve (`BLAST_LAUNCH_COINS`, the same launches the
 * holdings read names), so a bonding-curve coin is accounted for and a
 * tracked ecosystem pool's trades cannot crowd the account's own positions
 * out of the bounded scan. Both tests sit inside the scan, before the cap.
 *
 * The book's key is the coin, so a row naming a sale takes the coin that sale
 * delivers (`launch`, joined once over the capped rows, not per row): a
 * commit, its claim and later trades of the same coin land in one position,
 * whatever each row names. A sale with no coin deployed yet keys by the sale.
 */
// The `(SELECT ...)` wrap around the wallet array is not decoration. A bare
// `unnest($1::text[])` lets the planner read the array's real length, so every
// wallet count gets its own custom plan: measured on the primary, the prepared
// profile read fell to no generic plans at all and paid about 13 ms of planning
// on every call, against 0.15 ms with the wrap. The wrap hides the length
// behind a subquery, the estimate stays constant, and one generic plan serves
// every call. A replica `EXPLAIN` cannot show this — only the prepared path on
// the primary plans often enough to care. Same wrap in `pnl-ledger.ts` and
// `wallet-holdings.ts`; do not unwrap any of the three.
// Use chain PnL's completeness flag for trades, without taking its opening rows or trimming the
// raw history to its period. A synthetic trade without a classification cannot establish basis.
const LEDGER_SQL = `
  SELECT r.kind, coalesce(launch.coin_type, r.coin_type, r.presale_id) AS asset_id, r.presale_id, r.actor,
    r.quote_amount, r.coin_amount, r.quote_refund, r.usd_value,
    ${ACCOUNTING_COMPLETE_SQL} AS accounting_complete,
    r.digest, r.timestamp_ms, r.checkpoint, r.tx_slot, r.event_slot, r.part
  FROM unnest((SELECT $1::text[])) AS w(address)
  CROSS JOIN LATERAL (
    SELECT a.kind, a.coin_type, a.presale_id, a.actor, a.quote_amount::text AS quote_amount,
      a.coin_amount::text AS coin_amount,
      a.quote_refund::text AS quote_refund, a.usd_value::text AS usd_value,
      a.digest, a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
    FROM chain_read_v1.activity a
    WHERE a.actor = w.address AND a.kind = ANY($2::text[])
      AND CASE WHEN a.presale_id IS NOT NULL
        THEN EXISTS (SELECT 1 FROM ${SHOWN_PRESALES} s WHERE s.presale_id = a.presale_id)
        ELSE a.coin_type IN (SELECT c.coin_type FROM ${BLAST_LAUNCH_COINS} c) END
    ORDER BY a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
    LIMIT $3
  ) r
  LEFT JOIN (SELECT c.presale_id, c.coin_type FROM ${BLAST_LAUNCH_COINS} c WHERE c.presale_id IS NOT NULL) launch
    ON launch.presale_id = r.presale_id
  ${ACCOUNTING_FLOW_JOIN_SQL}
  ORDER BY r.timestamp_ms, r.checkpoint, r.tx_slot, r.event_slot, r.part`;

export const COST_BASIS_STATEMENTS = Object.freeze({ ledger: LEDGER_SQL });

export async function readCostBasisLedger(
  db: ReadableDatabase,
  wallets: readonly string[],
  rowsPerWallet = COST_BASIS_ROWS_PER_WALLET,
  presaleIds?: readonly string[],
): Promise<CostBasisLedger> {
  const addresses = [...new Set(wallets)];
  if (addresses.length === 0 || presaleIds?.length === 0) return { rows: [], truncated: false };
  // Apply the original history cap before selecting positions. Filtering inside
  // the scan could walk all unrelated history and hide account-wide truncation.
  const { rows } = await db.read<CostBasisRow>(LEDGER_SQL, [addresses, [...COST_BASIS_KINDS], rowsPerWallet + 1]);
  const perWallet = new Map<string, number>();
  for (const row of rows) perWallet.set(row.actor, (perWallet.get(row.actor) ?? 0) + 1);
  const truncated = [...perWallet.values()].some((count) => count > rowsPerWallet);
  if (truncated) recordMetric("social.cost_basis", { outcome: "truncated" });
  if (presaleIds === undefined) return { rows, truncated };
  // Once a selected presale names its coin, every trade of that coin belongs to the position.
  const selected = new Set(presaleIds);
  const assets = new Set<string>();
  for (const row of rows) {
    if (row.presale_id !== null && selected.has(row.presale_id)) assets.add(row.asset_id);
  }
  return { rows: rows.filter((row) => assets.has(row.asset_id)), truncated };
}

/**
 * The ledger, or null when it cannot be read (the activity view absent or
 * failing): every basis is then unknown, and the read it joins still
 * answers, as the portfolio's optional parts do.
 */
export async function readCostBasisLedgerOrNull(db: ReadableDatabase, wallets: readonly string[], presaleIds?: readonly string[]): Promise<CostBasisLedger | null> {
  try {
    return await readCostBasisLedger(db, wallets, COST_BASIS_ROWS_PER_WALLET, presaleIds);
  } catch {
    recordMetric("social.cost_basis", { outcome: "unavailable" });
    return null;
  }
}

// ---- exact arithmetic --------------------------------------------------

const USD_PLACES = 18;
const USD_UNIT = 10n ** BigInt(USD_PLACES);
const CENT = USD_UNIT / 100n;
const ATOMS = /^(0|[1-9][0-9]*)$/;
const DECIMAL = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

function atomsOf(text: string | null): bigint | null {
  return text !== null && ATOMS.test(text) ? BigInt(text) : null;
}

/** A non-negative decimal as an integer of 10⁻¹⁸ dollars (half up past 18 places, which blast-infra never writes). */
export function usdOf(text: string | null): bigint | null {
  const match = text === null ? null : DECIMAL.exec(text);
  if (!match) return null;
  const fraction = match[2] ?? "";
  const kept = BigInt(match[1] + fraction.slice(0, USD_PLACES).padEnd(USD_PLACES, "0"));
  return (fraction[USD_PLACES] ?? "0") >= "5" ? kept + 1n : kept;
}

/** `a × b / c`, half up; all non-negative and `c` positive. */
function mulDiv(a: bigint, b: bigint, c: bigint): bigint {
  return (2n * a * b + c) / (2n * c);
}

/** 10⁻¹⁸ dollars, non-negative, as two places, half up. */
function cents(usd: bigint): string {
  const total = (usd + CENT / 2n) / CENT;
  const digits = total.toString().padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** `a − b` of two two-place amounts, signed (`-12.40`). */
function centsDifference(a: string, b: string): string {
  const difference = BigInt(a.replace(".", "")) - BigInt(b.replace(".", ""));
  const magnitude = (difference < 0n ? -difference : difference).toString().padStart(3, "0");
  return `${difference < 0n ? "-" : ""}${magnitude.slice(0, -2)}.${magnitude.slice(-2)}`;
}

/** `numerator / denominator` to four places, half up; both positive. */
function fourPlaces(numerator: bigint, denominator: bigint): string {
  const digits = mulDiv(numerator, 10_000n, denominator).toString().padStart(5, "0");
  return `${digits.slice(0, -4)}.${digits.slice(-4)}`;
}

/**
 * The multiple of `atoms` (with `decimals`) at `price` over `basis`
 * (10⁻¹⁸ dollars): `atoms × price / 10^decimals / basis`, exact until its
 * four-place rounding. Null without a positive basis, held atoms or a price.
 */
function multipleOf(atoms: bigint, decimals: number, price: string, basis: bigint): string | null {
  const match = DECIMAL.exec(price);
  if (!match || basis <= 0n || atoms <= 0n) return null;
  const fraction = match[2] ?? "";
  const priceDigits = BigInt(match[1] + fraction);
  if (priceDigits === 0n) return null;
  return fourPlaces(atoms * priceDigits * USD_UNIT, 10n ** BigInt(decimals + fraction.length) * basis);
}

// ---- the rule -----------------------------------------------------------

/** One coin's average-cost state after the ledger, before it is measured against the balance. */
export type CoinLedgerState = Readonly<{
  asset_id: string;
  /** Atoms the ledger accounts for: acquired less disposed. */
  tracked: bigint;
  purchased: bigint | null;
  /** 10⁻¹⁸ dollars paid for `tracked`. */
  basis: bigint;
  /** Part of `tracked` came with no price (an unpriced commitment or buy). */
  unknown: boolean;
  /** Proceeds less cost of everything sold, 10⁻¹⁸ dollars, signed; null once some sale's cost or proceeds is unknown. */
  realised: bigint | null;
  /**
   * Everything sold, whatever it cost: the atoms and their proceeds in 10⁻¹⁸ dollars. Null once some sale's amount
   * or proceeds is unknown. A sale of tokens with no known cost still has known proceeds, so this can be known
   * where `realised` is not.
   */
  exits: Readonly<{ sold: bigint; proceeds: bigint }> | null;
}>;

/**
 * What a presale delivered to the account, summed over its wallets that
 * claimed: the tokens claimed and the commitments' USD that bought them.
 * Calls use only this acquisition, excluding later market buys (OA-9;
 * R3-32-AC-5).
 */
export type PresaleAcquisition = Readonly<{ presale_id: string; tokens: bigint; basis: bigint; unknown: boolean }>;

export type CostBasisBook = Readonly<{
  coins: ReadonlyMap<string, CoinLedgerState>;
  presales: ReadonlyMap<string, PresaleAcquisition>;
  /**
   * The coin each presale in the ledger delivered (its rows name both), so a
   * position, which is keyed by its presale, finds its coin's state.
   */
  saleCoins: ReadonlyMap<string, string>;
  /** Some wallet's history was longer than the read: every basis is unknown. */
  truncated: boolean;
}>;

type MutableCoin = { -readonly [K in keyof CoinLedgerState]: CoinLedgerState[K] };
function moveCustody(state: MutableCoin, row: CostBasisRow) {
  const atoms = BigInt(row.coin_amount!);
  if (row.kind === "pnl_transfer_out" && state.tracked >= atoms && state.tracked > 0n) {
    state.basis = mulDiv(state.basis, state.tracked - atoms, state.tracked);
    state.tracked -= atoms;
  } else {
    // An unordered movement can replace the entire inventory, even at the same balance.
    if (row.kind !== "pnl_transfer_in") state.basis = 0n;
    state.tracked = row.kind === "pnl_transfer_in" ? state.tracked + atoms : atoms;
    state.unknown = true;
  }
  if (state.tracked === 0n) {
    state.basis = 0n;
    state.unknown = false;
  }
}
type MutableAcquisition = { -readonly [K in keyof PresaleAcquisition]: PresaleAcquisition[K] };
type Commitments = { quote: bigint; usd: bigint; unpriced: boolean };

/**
 * Applies the rule to the account's rows in chain order. Per coin (keyed by
 * `asset_id`, the coin the indexer stamps on every row), across all the
 * account's wallets as one holding, so a transfer between them changes
 * nothing.
 */
export function costBasisBook(ledger: CostBasisLedger, observer?: {
  beforeRow?: (row: CostBasisRow, coins: ReadonlyMap<string, CoinLedgerState>) => void;
  onTransfer?: (coin: CoinLedgerState) => void;
  onBuy: (id: string, atoms: bigint, cost: bigint | null, bought: boolean) => void;
  onSale: (coin: CoinLedgerState, cost: bigint, gain: bigint | null, atoms: bigint) => void;
}): CostBasisBook {
  const coins = new Map<string, MutableCoin>();
  const presales = new Map<string, MutableAcquisition>();
  const saleCoins = new Map<string, string>();
  const commitments = new Map<string, Commitments>();
  const coin = (assetId: string): MutableCoin => {
    let state = coins.get(assetId);
    if (!state) coins.set(assetId, (state = { asset_id: assetId, tracked: 0n, basis: 0n, purchased: 0n, unknown: false, realised: 0n, exits: { sold: 0n, proceeds: 0n } }));
    return state;
  };
  const acquire = (state: MutableCoin, atoms: bigint, usd: bigint | null, bought = false) => {
    observer?.onBuy(state.asset_id, atoms, usd, bought);
    state.tracked += atoms;
    state.purchased = state.purchased === null || usd === null ? null : state.purchased + usd;
    if (usd === null) state.unknown = true;
    else state.basis += usd;
  };

  // The sale a commit and the claim it pays share; a row with no presale is its coin's alone.
  const saleOf = (row: CostBasisRow) => row.presale_id ?? row.asset_id;
  // A wallet's commitments to a presale, which its claim prices.
  const walletKey = (row: CostBasisRow) => `${saleOf(row)}|${row.actor}`;
  const claimTokens = (row: CostBasisRow) => {
    const tokens = atomsOf(row.coin_amount) ?? 0n;
    if (tokens === 0n) return; // a refund only (a cancelled sale): nothing acquired
    const commit = commitments.get(walletKey(row));
    const refund = atomsOf(row.quote_refund) ?? 0n;
    // The commitments' USD that bought the tokens: the share not refunded.
    const paid = !commit || commit.unpriced || commit.quote === 0n || refund > commit.quote
      ? null
      : mulDiv(commit.usd, commit.quote - refund, commit.quote);
    acquire(coin(row.asset_id), tokens, paid);
    const sale = saleOf(row);
    const acquisition = presales.get(sale) ?? { presale_id: sale, tokens: 0n, basis: 0n, unknown: false };
    acquisition.tokens += tokens;
    if (paid === null) acquisition.unknown = true;
    else acquisition.basis += paid;
    presales.set(sale, acquisition);
    return;
  };

  // Quantity held before launch, with no prelaunch acquisition cost or profit imported.
  const openingBalance = (row: CostBasisRow) => {
    const tokens = atomsOf(row.coin_amount);
    if (tokens !== null && tokens > 0n) acquire(coin(row.asset_id), tokens, null);
  };

  const commitQuote = (row: CostBasisRow) => {
    const key = walletKey(row);
    const commit = commitments.get(key) ?? { quote: 0n, usd: 0n, unpriced: false };
    const usd = usdOf(row.usd_value);
    commit.quote += atomsOf(row.quote_amount) ?? 0n;
    if (usd === null) commit.unpriced = true;
    else commit.usd += usd;
    commitments.set(key, commit);
  };

  const buyTokens = (row: CostBasisRow) => {
    const tokens = atomsOf(row.coin_amount);
    if (tokens === null || tokens === 0n) return;
    acquire(coin(row.asset_id), tokens, usdOf(row.usd_value), true);
  };

  const sellTokens = (row: CostBasisRow) => {
    const sold = atomsOf(row.coin_amount);
    if (sold === 0n) return;
    const state = coin(row.asset_id);
    const proceeds = usdOf(row.usd_value);
    state.exits = state.exits === null || sold === null || proceeds === null
      ? null
      : { sold: state.exits.sold + sold, proceeds: state.exits.proceeds + proceeds };
    if (sold === null) {
      state.realised = null;
      observer?.onSale(state, 0n, null, 0n);
      return;
    }
    if (state.tracked === 0n) {
      // Tokens the ledger never saw arrive (a transfer in): what they cost is unknown.
      state.realised = null;
      observer?.onSale(state, 0n, null, 0n);
      return;
    }
    const held = state.tracked;
    const unknownBefore = state.unknown;
    let cost: bigint;
    if (sold >= held) {
      // Everything the ledger accounts for is gone; nothing of unknown cost is left in it.
      cost = state.basis;
      state.basis = 0n;
      state.tracked = 0n;
      state.unknown = false;
    } else {
      const kept = mulDiv(state.basis, held - sold, held);
      cost = state.basis - kept;
      state.basis = kept;
      state.tracked = held - sold;
    }
    // Selling more than the ledger saw arrive: some of it came by a transfer in, at no known cost.
    const gain = row.pnl_cost_unknown || proceeds === null || unknownBefore || sold > held ? null : proceeds - cost;
    state.realised = state.realised === null || gain === null ? null : state.realised + gain;
    observer?.onSale(state, cost, gain, sold);
    return;
  };

  for (const row of ledger.rows) {
    observer?.beforeRow?.(row, coins);
    // A presale's rows name its coin, so a position keyed by the presale finds the coin's state.
    if (row.presale_id !== null) saleCoins.set(row.presale_id, row.asset_id);
    switch (row.kind) {
      case "pnl_opening_commitment": {
        // A later claim mixes prelaunch funding with any postlaunch contributions.
        commitments.set(walletKey(row), { quote: 0n, usd: 0n, unpriced: true });
        break;
      }
      case "pnl_transfer_in":
      case "pnl_transfer_out":
      case "pnl_unordered_balance": {
        const state = coin(row.asset_id);
        moveCustody(state, row);
        observer?.onTransfer?.(state);
        break;
      }
      case "pnl_opening_balance": {
        openingBalance(row);
        break;
      }
      case "trade_unresolved": {
        const state = coin(row.asset_id);
        state.unknown = true;
        state.realised = null;
        state.exits = null; // it may have been a sale
        break;
      }
      case "presale_commit": {
        commitQuote(row);
        break;
      }
      case "presale_claim": {
        claimTokens(row);
        break;
      }
      case "trade_buy": {
        buyTokens(row);
        break;
      }
      case "trade_sell": {
        sellTokens(row);
        break;
      }
    }
  }
  return { coins, presales, saleCoins, truncated: ledger.truncated };
}

/** The figures when the basis cannot be known (the ledger could not be read, or was cut short). */
export const UNKNOWN_BASIS: CostBasisFigures = Object.freeze({ basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null });

/** What the account holds of a coin now, and its latest price (freshness is checked at `nowMs`). */
export type CoinHolding = Readonly<{ balance: string; decimals: number; price: PortfolioPrice | null }>;

/**
 * One coin's four figures: the ledger's state measured against what is held
 * now. More held than the ledger accounts for is an unknown component
 * (`basis_complete: false`, no P&L); less held means tokens left without a
 * trade, at the average cost. `basis_usd` is the basis of what is held —
 * when incomplete, the part that is known (a lower bound, since no cost is
 * negative), or null when no part is. `pnl_usd` is `value − basis` at the
 * value the portfolio shows (`saleCoinValueUsd`, so the figures add up on
 * screen) and `pnl_multiple` `value / basis`; both are null when the basis
 * is zero or unknown, or the coin has no price fresher than 120 s.
 *
 * `key` names the position: the coin (its type, or its launch's asset id on
 * the PnL ledger) or the presale it came from, which the book resolves to the
 * coin it delivered.
 */
export function coinBasisFigures(book: CostBasisBook | null, key: string, holding: CoinHolding | null, nowMs: number): CostBasisFigures {
  if (book === null || book.truncated) return UNKNOWN_BASIS;
  const held = atomsOf(holding?.balance ?? "0");
  if (held === null) return UNKNOWN_BASIS;
  const state = book.coins.get(book.saleCoins.get(key) ?? key);
  // Held with no acquisition at all (a transfer in, an airdrop, a vesting claim).
  if (!state) return held === 0n ? NO_COST_BASIS : UNKNOWN_BASIS;
  let basis = state.basis;
  let unknown = state.unknown;
  if (held > state.tracked) unknown = true;
  else if (held < state.tracked) {
    basis = mulDiv(basis, held, state.tracked);
    if (held === 0n) unknown = false;
  }
  if (unknown) return basis === 0n ? UNKNOWN_BASIS : { ...UNKNOWN_BASIS, basis_usd: cents(basis) };
  const basisUsd = cents(basis);
  const price = holding?.price ?? undefined;
  if (basis === 0n || held === 0n || !holding || !isFreshPrice(price, nowMs)) {
    return { basis_usd: basisUsd, basis_complete: true, pnl_usd: null, pnl_multiple: null };
  }
  const value = atomsToUsd(held.toString(), holding.decimals, price.usd_price);
  const multiple = multipleOf(held, holding.decimals, price.usd_price, basis);
  if (value === null || multiple === null) return { basis_usd: basisUsd, basis_complete: true, pnl_usd: null, pnl_multiple: null };
  return { basis_usd: basisUsd, basis_complete: true, pnl_usd: centsDifference(value, basisUsd), pnl_multiple: multiple };
}

/** What a holder sold of a coin and the dollars it got; both null when any part is unknown, `"0"` and `"0.00"` when it never sold. */
export type CoinExitFigures = Readonly<{ sold_atoms: string | null; proceeds_usd: string | null }>;

export const UNKNOWN_EXITS: CoinExitFigures = Object.freeze({ sold_atoms: null, proceeds_usd: null });

/** One coin's exits, by the same `key` as `coinBasisFigures`. The total and its dollars, so several holders' average exit is Σ dollars ÷ Σ tokens. */
export function coinExitFigures(book: CostBasisBook | null, key: string): CoinExitFigures {
  if (book === null || book.truncated) return UNKNOWN_EXITS;
  const state = book.coins.get(book.saleCoins.get(key) ?? key);
  if (!state) return { sold_atoms: "0", proceeds_usd: cents(0n) };
  return state.exits === null ? UNKNOWN_EXITS : { sold_atoms: state.exits.sold.toString(), proceeds_usd: cents(state.exits.proceeds) };
}

/**
 * A call's multiple: the presale acquisition's tokens at the price now
 * over what they cost — the same arithmetic as `coinBasisFigures`, so a
 * position whose only acquisition is its claim answers the same four-place
 * figure on both paths. Null before a claim, with an unknown cost, or
 * without a price fresher than 120 s.
 */
export function presaleCallMultiple(acquisition: PresaleAcquisition | undefined, decimals: number, price: PortfolioPrice | null, nowMs: number): string | null {
  const fresh = price ?? undefined;
  if (!acquisition || acquisition.unknown || !isFreshPrice(fresh, nowMs)) return null;
  return multipleOf(acquisition.tokens, decimals, fresh.usd_price, acquisition.basis);
}

/** A holding the basis is measured against: a sale coin's (`readSaleCoinHoldings`) or a wallet's (`readWalletHoldings`). */
export type CostBasisHolding = Readonly<{
  coin_type: string;
  /** The presale the coin came from, when it had one. */
  presale_id?: string | null;
  balance: string;
  decimals: number;
  price: PortfolioPrice | null;
}>;

/**
 * The figures of every coin the account holds, for a read that has the
 * account's ledger and its holdings: the portfolio's coins and positions,
 * `/me/presales`' and the gold card's all answer from this one function.
 * Either missing (null: its read failed) makes every basis unknown, since the
 * basis is measured against what is held.
 *
 * The lookup takes a coin type or a presale id, whichever the row on screen
 * is keyed by: a portfolio coin asks by its type (a bonding-curve coin has no
 * presale), a position by its presale.
 */
export function costBasisFiguresOf(
  ledger: CostBasisLedger | null,
  holdings: readonly CostBasisHolding[] | null,
  nowMs: number,
  includeUnavailableReason = false,
): (key: string) => CostBasisFigures {
  if (ledger === null || ledger.truncated || holdings === null) return () => UNKNOWN_BASIS;
  const book = costBasisBook(ledger);
  const unaccounted = new Map<string, CostBasisFigures>();
  for (const id of ledger.uncoveredAssets ?? []) unaccounted.set(id, UNKNOWN_BASIS);
  for (const row of ledger.rows) {
    if (row.accounting_complete === null && includeUnavailableReason) {
      unaccounted.set(row.asset_id, { ...UNKNOWN_BASIS, basis_unavailable_reason: "missing_trade_classification" });
    } else if (!isAccounted(row) && !unaccounted.has(row.asset_id)) {
      unaccounted.set(row.asset_id, UNKNOWN_BASIS);
    }
  }
  const held = new Map<string, CostBasisHolding>();
  for (const holding of holdings) {
    held.set(holding.coin_type, holding);
    // A position names its presale; its holding is the sale coin's, whatever the ledger knows.
    if (holding.presale_id) held.set(holding.presale_id, holding);
  }
  const figures = new Map<string, CostBasisFigures>();
  return (key) => {
    const holding = held.get(key) ?? null;
    // A position asked by its presale finds its coin through the holding when no ledger row names the sale
    // (only untagged trades of the coin), so the book's key is the coin either way.
    const asset = book.saleCoins.get(key) ?? holding?.coin_type ?? key;
    const unavailable = unaccounted.get(asset);
    const tracked = book.coins.get(asset)?.tracked;
    if (ledger.heldAssets && tracked !== undefined && tracked > BigInt(holding?.balance ?? "0")) return UNKNOWN_BASIS;
    if (unavailable) return unavailable;
    let answer = figures.get(key);
    if (!answer) figures.set(key, (answer = coinBasisFigures(book, asset, holding, nowMs)));
    return answer;
  };
}
