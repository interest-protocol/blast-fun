/** The activity kinds the basis reads, in the order the log can hold them. */
export const COST_BASIS_KINDS = ["presale_commit", "presale_claim", "trade_buy", "trade_sell", "trade_unresolved"] as const;
export type CostBasisKind = (typeof COST_BASIS_KINDS)[number] | "pnl_opening_balance" | "pnl_opening_commitment"
  | "pnl_transfer_in" | "pnl_transfer_out" | "pnl_unordered_balance" | "reward_paid";

/**
 * The most activity rows read per wallet (the oldest first). A wallet with
 * more makes every basis of its account unknown rather than wrong: this bounds a synchronous
 * read. The Smart Money worker persists the book across pages instead.
 */
export const COST_BASIS_ROWS_PER_WALLET = 10_000;

/** One activity row as the basis reads it: amounts are atoms and USD as `numeric` text. */
export type CostBasisRow = Readonly<{
  /** False for a known incomplete flow, null for a raw synthetic trade with no classification. */
  accounting_complete?: boolean | null;
  kind: CostBasisKind;
  timestamp_ms?: string;
  pnl_cost_unknown?: boolean;
  /** A presale claim whose coins all went into a vesting schedule for the wallet. It gets them later, as they unlock. */
  vested?: boolean;
  /** A transfer in that such a schedule paid, by its own event. Anything else a contract pays out is no unlock. */
  unlocked?: boolean;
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

/**
 * The account's rows in chain order, and whether the read could not complete them. `overLimit`
 * marks the one incomplete case a higher row bound fixes: some wallet had more rows than the read takes.
 * `unread` marks the one that costs nothing: a wallet not synced to a checkpoint the ledger reaches, so nothing was read.
 */
export type CostBasisLedger = Readonly<{ rows: readonly CostBasisRow[]; truncated: boolean; overLimit?: true; unread?: true;
  observation?: Readonly<{ checkpoint: string; as_of_ms: number }>;
  uncoveredAssets?: ReadonlySet<string>; heldAssets?: readonly string[];
  /** The receipts had not reached the read for some coin: what is unknown now can be known in the next read. */
  trailing?: true;
}>;

const USD_PLACES = 18;
const ATOMS = /^(0|[1-9][0-9]*)$/;
export const DECIMAL = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

export function atomsOf(text: string | null): bigint | null {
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
export function mulDiv(a: bigint, b: bigint, c: bigint): bigint {
  return (2n * a * b + c) / (2n * c);
}

/** Atoms and the 10⁻¹⁸ dollars paid for them, unless some came with no price. */
type Lot = Readonly<{ atoms: bigint; basis: bigint; unknown: boolean }>;

/** One coin's average-cost state after the ledger, before it is measured against the balance. */
export type CoinLedgerState = Readonly<{
  asset_id: string;
  /** Atoms bought, claimed or paid as a holder reward, less disposed. */
  tracked: bigint;
  /**
   * Atoms somebody sent: held, but never bought, so they stay outside the cost and the profit. A sale takes the
   * bought atoms first and a transfer out the sent ones, so coins from a stranger never change a holder's profit.
   */
  received: bigint;
  /** Bought atoms that left without a sale (a pool deposit, another wallet) and their cost: the same number coming back is not a gift. */
  away: Lot;
  /** A vested claim's atoms still in their schedule, and what they cost. Each is acquired as it unlocks. */
  locked: Lot;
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

type BasisObserver = {
  beforeRow?: (row: CostBasisRow, coins: ReadonlyMap<string, CoinLedgerState>) => void;
  /** Bought coins left without a sale or came back. */
  onTransfer?: (coin: CoinLedgerState) => void;
  onBuy: (id: string, atoms: bigint, cost: bigint | null, bought: boolean) => void;
  /** The bought part of a sale: its atoms, their cost and what they gained. Not called when only sent coins were sold. */
  onSale: (coin: CoinLedgerState, cost: bigint, gain: bigint | null, atoms: bigint) => void;
  /** Every sale whole, sent coins included. */
  onProceeds?: (id: string, atoms: bigint, proceeds: bigint | null) => void;
};

const NO_LOT: Lot = Object.freeze({ atoms: 0n, basis: 0n, unknown: false });

type MutableCoin = { -readonly [K in keyof CoinLedgerState]: CoinLedgerState[K] };
type MutableAcquisition = { -readonly [K in keyof PresaleAcquisition]: PresaleAcquisition[K] };

const least = (a: bigint, b: bigint) => a < b ? a : b;

/** `atoms` of a lot, one or more, at their share of its cost, and what is left of it. */
function take(lot: Lot, atoms: bigint): Readonly<{ basis: bigint; rest: Lot }> {
  const basis = mulDiv(lot.basis, atoms, lot.atoms);
  return { basis, rest: atoms === lot.atoms ? NO_LOT : { ...lot, atoms: lot.atoms - atoms, basis: lot.basis - basis } };
}

function bringBack(state: MutableCoin, atoms: bigint) {
  const { away } = state;
  const returned = least(atoms, away.atoms);
  state.received += atoms - returned;
  if (returned === 0n) return;
  const { basis, rest } = take(away, returned);
  state.tracked += returned;
  state.basis += basis;
  state.unknown ||= away.unknown;
  state.away = rest;
}

function sendAway(state: MutableCoin, atoms: bigint) {
  const received = least(atoms, state.received);
  const bought = least(atoms - received, state.tracked);
  state.received -= received;
  if (bought === 0n) return;
  const basis = mulDiv(state.basis, bought, state.tracked);
  state.away = { atoms: state.away.atoms + bought, basis: state.away.basis + basis, unknown: state.away.unknown || state.unknown };
  state.tracked -= bought;
  state.basis -= basis;
  if (state.tracked === 0n) state.unknown = false;
}

/**
 * An unordered movement can replace the entire inventory, even at the same balance. Bought coins it does not leave in
 * the wallet are away at a cost nobody can tell any more: were they to come back, they are still no gift.
 */
function replaceInventory(state: MutableCoin, atoms: bigint) {
  const bought = state.tracked + state.away.atoms;
  state.away = bought > atoms ? { atoms: bought - atoms, basis: 0n, unknown: true } : NO_LOT;
  state.basis = 0n;
  state.tracked = atoms;
  state.received = 0n;
  state.unknown = atoms > 0n;
}

/** A buy or claim that does not say how many coins came: what they cost and what a sale gains is unknown, and they are no gift. */
function acquireUnknownSize(state: MutableCoin) {
  state.unknown = true;
  state.realised = null;
  state.purchased = null;
}

export type Commitments = { quote: bigint; usd: bigint; unpriced: boolean };

/**
 * Applies the rule to the account's rows in chain order. Per coin (keyed by
 * `asset_id`, the coin the indexer stamps on every row), across all the
 * account's wallets as one holding, so a transfer between them changes
 * nothing.
 */
export function costBasisBook(ledger: CostBasisLedger, observer?: BasisObserver): CostBasisBook {
  const book = createBasisAccumulator(observer);
  for (const row of ledger.rows) book.apply(row);
  return { coins: book.coins, presales: book.presales, saleCoins: book.saleCoins, truncated: ledger.truncated };
}

/** A worker resumes a wallet/coin pair between committed pages. Portfolio reads start empty. */
export function createBasisAccumulator(observer?: BasisObserver) {
  const coins = new Map<string, MutableCoin>();
  const presales = new Map<string, MutableAcquisition>();
  const saleCoins = new Map<string, string>();
  const commitments = new Map<string, Commitments>();
  const coin = (assetId: string): MutableCoin => {
    let state = coins.get(assetId);
    if (!state) coins.set(assetId, (state = { asset_id: assetId, tracked: 0n, received: 0n, away: NO_LOT, locked: NO_LOT, basis: 0n, purchased: 0n, unknown: false, realised: 0n, exits: { sold: 0n, proceeds: 0n } }));
    return state;
  };
  const acquire = (state: MutableCoin, atoms: bigint, usd: bigint | null, bought = false) => {
    observer?.onBuy(state.asset_id, atoms, usd, bought);
    state.tracked += atoms;
    state.purchased = state.purchased === null || usd === null ? null : state.purchased + usd;
    if (usd === null) state.unknown = true;
    else state.basis += usd;
  };
  /** Acquires what the schedule paid out of the locked atoms, and returns what no claim explains. */
  const unlock = (state: MutableCoin, atoms: bigint): bigint => {
    const { locked } = state;
    const unlocked = least(atoms, locked.atoms);
    if (unlocked === 0n) return atoms;
    const { basis, rest } = take(locked, unlocked);
    state.locked = rest;
    acquire(state, unlocked, locked.unknown ? null : basis);
    return atoms - unlocked;
  };

  // The sale a commit and the claim it pays share; a row with no presale is its coin's alone.
  const saleOf = (row: CostBasisRow) => row.presale_id ?? row.asset_id;
  // A wallet's commitments to a presale, which its claim prices.
  const walletKey = (row: CostBasisRow) => `${saleOf(row)}|${row.actor}`;
  const claimTokens = (row: CostBasisRow) => {
    const tokens = atomsOf(row.coin_amount);
    if (tokens === null) {
      acquireUnknownSize(coin(row.asset_id));
      return;
    }
    if (tokens === 0n) return; // a refund only (a cancelled sale): nothing acquired
    // A wallet claims a sale once (the presale's `Claimed` takes its whole commitment out of
    // `remaining_commitments`), so pricing the claim from every commitment counts each dollar once.
    const commit = commitments.get(walletKey(row));
    const refund = atomsOf(row.quote_refund) ?? 0n;
    // The commitments' USD that bought the tokens: the share not refunded.
    const paid = !commit || commit.unpriced || commit.quote === 0n || refund > commit.quote
      ? null
      : mulDiv(commit.usd, commit.quote - refund, commit.quote);
    const state = coin(row.asset_id);
    if (row.vested) {
      const { locked } = state;
      state.locked = { atoms: locked.atoms + tokens, basis: locked.basis + (paid ?? 0n), unknown: locked.unknown || paid === null };
    } else acquire(state, tokens, paid);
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
    if (tokens === null) {
      acquireUnknownSize(coin(row.asset_id));
      return;
    }
    if (tokens === 0n) return;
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
    observer?.onProceeds?.(state.asset_id, sold, proceeds);
    const held = state.tracked;
    const fromBought = least(sold, held);
    state.received -= least(sold - fromBought, state.received);
    // Only coins somebody sent were sold: nothing the holder bought was gained or lost.
    if (fromBought === 0n) return;
    const unknownBefore = state.unknown;
    const kept = mulDiv(state.basis, held - fromBought, held);
    const cost = state.basis - kept;
    state.basis = kept;
    state.tracked = held - fromBought;
    // Everything bought is gone; nothing of unknown cost is left in it.
    if (state.tracked === 0n) state.unknown = false;
    const profit = row.pnl_cost_unknown || proceeds === null || unknownBefore ? null : mulDiv(proceeds, fromBought, sold) - cost;
    state.realised = state.realised === null || profit === null ? null : state.realised + profit;
    observer?.onSale(state, cost, profit, fromBought);
    // A later closed lot can have a known result even when a prior sale was unpriced.
    return profit;
  };

  function apply(row: CostBasisRow) {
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
        const moved = BigInt(row.coin_amount!);
        const atoms = row.unlocked ? unlock(state, moved) : moved;
        const bought = state.tracked;
        if (row.kind === "pnl_transfer_in") bringBack(state, atoms);
        else if (row.kind === "pnl_transfer_out") sendAway(state, atoms);
        else replaceInventory(state, atoms);
        // Coins somebody sent, in or out, leave the bought part as it was.
        if (row.kind === "pnl_unordered_balance" || state.tracked !== bought) observer?.onTransfer?.(state);
        break;
      }
      case "pnl_opening_balance": {
        openingBalance(row);
        break;
      }
      case "trade_unresolved": {
        const state = coin(row.asset_id);
        acquireUnknownSize(state); // it may have been a buy
        state.exits = null; // or a sale
        break;
      }
      case "reward_paid": {
        // A holder reward is the coin's own payout, not somebody's transfer: coins that cost nothing.
        const tokens = atomsOf(row.coin_amount);
        if (tokens !== null && tokens > 0n) acquire(coin(row.asset_id), tokens, 0n);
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
        return sellTokens(row);
      }
    }
  }
  return { apply, coins, presales, saleCoins, commitments, walletKey };
}
