import { atomsOf, COST_BASIS_KINDS, COST_BASIS_ROWS_PER_WALLET, costBasisBook, DECIMAL, mulDiv,
  type CoinLedgerState, type CostBasisBook, type CostBasisLedger, type CostBasisRow, type PresaleAcquisition } from "@blast/core/modules/social/portfolio/cost-book.ts";
export { usdOf, COST_BASIS_KINDS, COST_BASIS_ROWS_PER_WALLET, costBasisBook, type CoinLedgerState, type CostBasisBook,
  type CostBasisKind, type CostBasisLedger, type CostBasisRow, type PresaleAcquisition } from "@blast/core/modules/social/portfolio/cost-book.ts";
import { exactText } from "@blast/core/lib/exact-amount.ts";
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
 * realised part (`proceeds − that cost`) is kept apart. A commitment or trade
 * with no price leaves the basis **incomplete** (`basis_complete: false`) and
 * no P&L or multiple is given. Tokens that left without a trade (a transfer
 * out, a liquidity deposit) leave at the average cost.
 *
 * **Coins nobody bought** (2026-12-23). A holder reward is the coin's own
 * payout: it joins the holding at $0. Coins somebody sent (a transfer, an
 * airdrop, a vesting claim) stay outside the cost and the P&L, and the rest
 * is answered as if they were not there: a sale takes the bought coins first,
 * a transfer out the sent ones, so a stranger's dust changes no figure.
 *
 * **Exact.** Atoms are integers, USD is an integer of 10⁻¹⁸ dollars
 * (blast-infra's own `usd_value` precision), and every step is integer
 * arithmetic. The only roundings are a claim's or a sell's pro-rata share
 * (half up at 10⁻¹⁸), and the answer's: cents half up, the multiple half up
 * at four places. No intermediate price is rounded.
 */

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

const USD_UNIT = 10n ** 18n;
const CENT = USD_UNIT / 100n;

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

/** The figures when the basis cannot be known (the ledger could not be read, or was cut short). */
export const UNKNOWN_BASIS: CostBasisFigures = Object.freeze({ basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null });

/** What the account holds of a coin now, and its latest price (freshness is checked at `nowMs`). */
export type CoinHolding = Readonly<{ balance: string; decimals: number; price: PortfolioPrice | null }>;

/**
 * One coin's four figures: the ledger's state measured against what is held
 * now. More held than the ledger accounts for was sent to the holder and is
 * left out (`received`); less held means tokens left without a trade, at the
 * average cost. `basis_usd` is the basis of the bought part of what is held —
 * when incomplete, the part that is known (a lower bound, since no cost is
 * negative), or null when no part is. `pnl_usd` is the bought part's
 * `value − basis` and `pnl_multiple` its `value / basis`; both are null when
 * the basis is zero or unknown, or the coin has no price fresher than 120 s.
 *
 * `includeExactBasis` adds the complete basis before its rounding to cents.
 *
 * `key` names the position: the coin (its type, or its launch's asset id on
 * the PnL ledger) or the presale it came from, which the book resolves to the
 * coin it delivered.
 */
export function coinBasisFigures(book: CostBasisBook | null, key: string, holding: CoinHolding | null, nowMs: number, includeExactBasis = false): CostBasisFigures {
  if (book === null || book.truncated) return UNKNOWN_BASIS;
  const held = atomsOf(holding?.balance ?? "0");
  if (held === null) return UNKNOWN_BASIS;
  const state = book.coins.get(book.saleCoins.get(key) ?? key);
  // Held with no acquisition at all (a transfer in, an airdrop, a vesting claim): there is no cost to measure.
  if (!state) return NO_COST_BASIS;
  const bought = held < state.tracked ? held : state.tracked;
  const basis = held < state.tracked ? mulDiv(state.basis, held, state.tracked) : state.basis;
  if (state.unknown && held > 0n) return basis === 0n ? UNKNOWN_BASIS : { ...UNKNOWN_BASIS, basis_usd: cents(basis) };
  const basisUsd = cents(basis);
  const known = { basis_usd: basisUsd, ...(includeExactBasis ? { basis_usd_exact: exactText({ n: basis, scale: 18 }) } : {}), basis_complete: true };
  const price = holding?.price ?? undefined;
  if (basis === 0n || bought === 0n || !holding || !isFreshPrice(price, nowMs)) {
    return { ...known, pnl_usd: null, pnl_multiple: null };
  }
  const value = atomsToUsd(bought.toString(), holding.decimals, price.usd_price);
  const multiple = multipleOf(bought, holding.decimals, price.usd_price, basis);
  if (value === null || multiple === null) return { ...known, pnl_usd: null, pnl_multiple: null };
  return { ...known, pnl_usd: centsDifference(value, basisUsd), pnl_multiple: multiple };
}

/** How much of `held` the holder bought, claimed or was paid as a reward, by the same `key`: what `coinBasisFigures` measures. */
export function boughtAtoms(book: CostBasisBook, key: string, held: bigint): bigint {
  const tracked = book.coins.get(book.saleCoins.get(key) ?? key)?.tracked ?? 0n;
  return held < tracked ? held : tracked;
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
 * What a holder paid for a coin, by the same `key`: every buy and presale claim at its own time, two places.
 * `"0.00"` when it never bought; null when any acquisition's dollars are unknown (an unpriced buy or commitment,
 * an unresolved trade) or the history was cut. Tokens that arrived by transfer were not bought and change nothing.
 */
export function coinBoughtUsd(book: CostBasisBook | null, key: string): string | null {
  if (book === null || book.truncated) return null;
  const state = book.coins.get(book.saleCoins.get(key) ?? key);
  if (!state) return cents(0n);
  return state.purchased === null ? null : cents(state.purchased);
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

/** What a settled ledger says is held of a coin: the bought part and the part somebody sent. */
export function ledgerBalance(state: CoinLedgerState | undefined): bigint {
  return state ? state.tracked + state.received : 0n;
}

/**
 * The figures of a holding as a reader without `received_atoms` gets them: incomplete, since it would set the cost of
 * the bought part against the whole balance.
 */
export function incompleteBasis({ basis_usd }: CostBasisFigures): CostBasisFigures {
  return { ...UNKNOWN_BASIS, basis_usd: basis_usd === "0.00" ? null : basis_usd };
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

export type CostBasisOptions = Readonly<{
  includeUnavailableReason?: boolean;
  includeExactBasis?: boolean;
  /** Leave the coins somebody sent out of the basis and say how many there are (`PORTFOLIO_RECEIVED_PARAM`). */
  includeReceived?: boolean;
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
  { includeUnavailableReason = false, includeExactBasis = false, includeReceived = false }: CostBasisOptions = {},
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
    const balance = BigInt(holding?.balance ?? "0");
    // A settled ledger names every movement, so a balance it does not add up to hides one. A raw one names no transfers.
    const explained = ledger.heldAssets ? ledgerBalance(book.coins.get(asset)) : balance;
    if (explained > balance) return UNKNOWN_BASIS;
    if (unavailable) return unavailable;
    let answer = figures.get(key);
    if (!answer) {
      answer = coinBasisFigures(book, asset, holding, nowMs, includeExactBasis);
      const received = balance - boughtAtoms(book, asset, balance);
      if (includeReceived && answer.basis_complete && explained === balance) answer = { ...answer, received_atoms: received.toString() };
      else if (received > 0n) answer = incompleteBasis(answer);
      figures.set(key, answer);
    }
    return answer;
  };
}
