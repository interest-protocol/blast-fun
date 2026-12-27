import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialAccountWallet } from "@blast/core/modules/social/contracts/me.ts";
import type { CostBasisFigures } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { PnlAsset, PnlFigures, SocialPnl } from "@blast/core/modules/social/contracts/pnl.ts";
import { createBasisAccumulator, mulDiv } from "@blast/core/modules/social/portfolio/cost-book.ts";
import { readWalletHoldings, walletHoldingValue, type WalletHolding, type WalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { readPnlLedger } from "@blast/server/modules/social/portfolio/pnl-ledger.ts";
import { coinBasisFigures, ledgerBalance, type CoinLedgerState, type CostBasisBook, type CostBasisLedger, type CostBasisRow } from "@blast/server/modules/social/portfolio/cost-basis.ts";

type AssetMetadata = Readonly<{ quote_type?: string | null; presale_id: string | null; launch_id?: string | null; coin_type: string; symbol: string; icon_url: string | null; decimals: number }>;
export type PnlAssetMetadata = AssetMetadata;
const UNKNOWN: PnlFigures = Object.freeze({ realized_usd: null, unrealized_usd: null, total_usd: null });
const USD_UNIT = 10n ** 18n;

/** Integer USD units (10^-18) to signed cents, half away from zero. */
export function usd(absoluteUnits: bigint): string {
  const negative = absoluteUnits < 0n;
  const magnitude = negative ? -absoluteUnits : absoluteUnits;
  const cents = (magnitude + USD_UNIT / 200n) / (USD_UNIT / 100n);
  const digits = cents.toString().padStart(3, "0");
  return `${negative && cents !== 0n ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Add displayed cents exactly; any unknown component makes the total unknown. */
export function sum(values: readonly (string | null)[]): string | null {
  let cents = 0n;
  for (const value of values) {
    if (value === null) return null;
    cents += BigInt(value.replace(".", ""));
  }
  return usd(cents * (USD_UNIT / 100n));
}

function unrealizedPnl(figures: CostBasisFigures, holding: WalletHolding | undefined, tracked: bigint, nowMs: number): string | null {
  if (tracked === 0n) return "0.00";
  if (!holding || !figures.basis_complete || figures.basis_usd === null) return null;
  const value = walletHoldingValue({ ...holding, balance: tracked.toString() }, nowMs);
  return sum([value, `-${figures.basis_usd}`]);
}

function launchIdentity(item: AssetMetadata): Pick<PnlAsset, "presale_id" | "launch_id"> {
  return { presale_id: item.presale_id, ...(item.launch_id ? { launch_id: item.launch_id } : {}) };
}

/** The bought part of every sale of one launch: its atoms, their cost in 10⁻¹⁸ dollars, how many sales and when the last was. A sale over several pools is one. */
type SoldCoins = Readonly<{ atoms: bigint; cost: bigint; count: number; last_ms: number | null }>;
/** The same for the sales of one hour, and what they made. By hour, so a bot's thousand sales take no more memory than one. */
export type SoldInHour = Readonly<SoldCoins & { hour_ms: number; gain: bigint; last_ms: number }>;
const HOUR_MS = 3_600_000;

/**
 * A ledger after its last row: all that a new price or balance needs. It holds no rows, so the leaderboard keeps one
 * for every account (`trader-histories.ts`) and reads a wallet's history again only when there is something new in it.
 */
export type PnlHistory = Readonly<{
  book: CostBasisBook;
  /** The Blast launches the rows and the wallet name. */
  assetIds: readonly string[];
  heldAssets: readonly string[];
  /** Launches with a row nobody could account for, or without receipts. */
  unaccounted: ReadonlySet<string>;
  /** What left a launch's cost or realized result unknown, for the launches where something did. */
  gaps: ReadonlyMap<string, HistoryGap>;
  /** What was sold, by launch. */
  sold: ReadonlyMap<string, SoldCoins>;
  /** What was sold since the time asked for, by launch and hour, the oldest first. */
  soldLately: ReadonlyMap<string, readonly SoldInHour[]>;
  /** When the bought coins held now were first bought, by launch. */
  boughtMs: ReadonlyMap<string, number>;
  /** Whether receipts settled the ledger: what it says is held must then be the wallet's whole balance. */
  settled: boolean;
  /** How many rows it was made from. */
  rows: number;
}> & Pick<CostBasisLedger, "observation" | "overLimit" | "unread">;

/**
 * Coins held from before the period, a presale claim whose commitments have no dollars, a balance change its trades do
 * not explain, or a trade without dollars or an amount.
 */
type HistoryGap = "opening" | "claim" | "movement" | "trade";

function hasGap(coin: CoinLedgerState | undefined): boolean {
  return coin !== undefined && (coin.unknown || coin.locked.unknown || coin.realised === null);
}

/** The gap the row opened. Coins that left at an unknown cost bring back the gap they had. */
function gapOpenedBy(row: CostBasisRow, before: HistoryGap | undefined): HistoryGap {
  if (row.pnl_cost_unknown) return "movement";
  switch (row.kind) {
    case "pnl_opening_balance": return "opening";
    case "presale_claim": return "claim";
    case "pnl_transfer_in": return before ?? "movement";
    case "pnl_unordered_balance": return "movement";
    default: return "trade";
  }
}

export function pnlHistory(ledger: CostBasisLedger, observer?: Parameters<typeof createBasisAccumulator>[0], latelyFromMs = Infinity): PnlHistory {
  const sold = new Map<string, SoldCoins>();
  const soldLately = new Map<string, SoldInHour[]>();
  const boughtMs = new Map<string, number>();
  let rowMs: number | null = null;
  const { apply, coins, presales, saleCoins } = createBasisAccumulator({
    ...observer,
    onBuy: (...buy) => observer?.onBuy(...buy),
    onSale: (coin, cost, gain, atoms) => {
      observer?.onSale(coin, cost, gain, atoms);
      if (atoms === 0n) return;
      const before = sold.get(coin.asset_id) ?? { atoms: 0n, cost: 0n, count: 0, last_ms: null };
      const sameSale = rowMs !== null && rowMs === before.last_ms;
      sold.set(coin.asset_id, { atoms: before.atoms + atoms, cost: before.cost + cost, count: before.count + (sameSale ? 0 : 1), last_ms: rowMs });
      if (rowMs === null || gain === null || rowMs < latelyFromMs) return;
      const hours = soldLately.get(coin.asset_id) ?? [];
      const hour_ms = rowMs - (rowMs % HOUR_MS);
      const same = hours.at(-1)?.hour_ms === hour_ms ? hours.pop() : undefined;
      hours.push({ hour_ms, atoms: (same?.atoms ?? 0n) + atoms, cost: (same?.cost ?? 0n) + cost, gain: (same?.gain ?? 0n) + gain,
        count: (same?.count ?? 0) + (same?.last_ms === rowMs ? 0 : 1), last_ms: rowMs });
      soldLately.set(coin.asset_id, hours);
    },
  });
  const holdsBought = (id: string) => (coins.get(id)?.tracked ?? 0n) > 0n;
  const gaps = new Map<string, HistoryGap>();
  for (const row of ledger.rows) {
    const id = row.asset_id;
    const hadGap = hasGap(coins.get(id));
    const held = holdsBought(id);
    rowMs = row.timestamp_ms === undefined ? null : Number(row.timestamp_ms);
    apply(row);
    if (!hadGap && hasGap(coins.get(id))) gaps.set(id, gapOpenedBy(row, gaps.get(id)));
    // Coins that only come back were bought before they left.
    const cameBack = row.kind === "pnl_transfer_in" && boughtMs.has(id);
    if (rowMs !== null && !held && !cameBack && holdsBought(id)) boughtMs.set(id, rowMs);
  }
  const unaccounted = new Set(ledger.rows.flatMap((row) => row.accounting_complete === false ? [row.asset_id] : []));
  for (const id of ledger.uncoveredAssets ?? []) unaccounted.add(id);
  return {
    book: { coins, presales, saleCoins, truncated: ledger.truncated }, assetIds: pnlAssetIds(ledger), heldAssets: ledger.heldAssets ?? [],
    unaccounted, gaps, sold, soldLately, boughtMs,
    settled: ledger.uncoveredAssets !== undefined, rows: ledger.rows.length,
    observation: ledger.observation, overLimit: ledger.overLimit, unread: ledger.unread,
  };
}

/**
 * Whether every launch's history is complete, and whether one launch's is. A cut-short ledger or an unsynced
 * wallet can hide any coin's rows; a row the indexer could not account for only hides its own coin's.
 */
function historyCompleteness({ book, unaccounted }: PnlHistory, wallet: WalletHoldings) {
  const readComplete = !book.truncated && !wallet.holdings.some(h => h.missingCurve) && wallet.sync.status === "ready";
  return { all: readComplete && unaccounted.size === 0, of: (assetId: string) => readComplete && !unaccounted.has(assetId) };
}

function completeBasisUsd(figures: CostBasisFigures): string | null {
  return figures.basis_complete ? figures.basis_usd : null;
}

type Line = { prices: number[]; bought: boolean };

/** Downsample by execution order, keeping the real entry and exit. Never synthesize ticks. */
function lineOf(line?: Line) {
  if (!line || line.prices.length === 0) return {};
  const prices = line.prices;
  if (prices.length <= 44) return line;
  return { bought: line.bought, prices: Array.from({ length: 44 }, (_, i) => prices[Math.round(i * (prices.length - 1) / 43)]!) };
}

function purchaseCost(coin: CoinLedgerState) {
  if (coin.unknown || coin.realised === null || !coin.exits || coin.purchased === null) return {};
  return { invested_usd: usd(coin.purchased) };
}

/** Each full exit ends a trade even when its cost was unknown. Lifetime accounting stays separate. */
function walletTrades() {
  const sold = new Map<string, { gain: bigint | null }>();
  const closed = new Map<string, NonNullable<PnlAsset["last_closed_trade"]>>();
  const lines = new Map<string, Line>();
  const purchases = new Map<string, bigint>();
  /**
   * The cost of the coins that were away when a trade ended, and of all the coins away now. Coins away are one pool at
   * its average cost, so each return brings the next trade its share of the first.
   */
  const leftOut = new Map<string, Readonly<{ cost: bigint; away: bigint }>>();
  const onBuy = (id: string, atoms: bigint, cost: bigint | null, bought: boolean) => {
    if (cost !== null) purchases.set(id, (purchases.get(id) ?? 0n) + cost);
    const line = lines.get(id) ?? { prices: [], bought };
    // A presale allocation contributes to cost, but it is not a market execution.
    if (bought && cost !== null) {
      if (!line.prices.length) line.bought = true;
      line.prices.push(Number(cost) / 1e18 / Number(atoms));
    }
    lines.set(id, line);
  };
  const onSale = (coin: CoinLedgerState, cost: bigint, gain: bigint | null, atoms: bigint) => {
    const id = coin.asset_id;
    const line = lines.get(id);
    if (gain !== null && atoms > 0n) line?.prices.push(Number(cost + gain) / 1e18 / Number(atoms));
    const previous = sold.get(id);
    const realized = gain === null || previous?.gain === null ? null : (previous?.gain ?? 0n) + gain;
    if (coin.tracked > 0n) {
      sold.set(id, { gain: realized });
      return;
    }
    sold.delete(id);
    lines.delete(id);
    const invested = purchases.get(id);
    endPurchases(coin);
    if (realized === null || invested === undefined) closed.delete(id);
    else closed.set(id, { ...lineOf(line), invested_usd: usd(invested), realized_usd: usd(realized) });
  };
  const amounts = (coin: CoinLedgerState, balance: bigint, accounted: boolean) => {
    if (!accounted || balance !== ledgerBalance(coin)) return {};
    const last = closed.get(coin.asset_id);
    const partial = sold.get(coin.asset_id);
    const open = coin.tracked > 0n && !coin.unknown && partial?.gain !== null
      ? { ...lineOf(lines.get(coin.asset_id)), invested_usd: usd(purchases.get(coin.asset_id) ?? coin.basis), realized_usd: usd(partial?.gain ?? 0n) }
      : undefined;
    return { ...purchaseCost(coin), ...(open ? { open_trade: open } : {}), ...(last ? { last_closed_trade: last } : {}) };
  };
  function onTransfer(coin: CoinLedgerState) {
    const id = coin.asset_id;
    if (coin.tracked === 0n) {
      sold.delete(id);
      lines.delete(id);
      endPurchases(coin);
      return;
    }
    const { cost, away } = leftOut.get(id) ?? { cost: 0n, away: 0n };
    const stillLeftOut = coin.away.basis < away ? mulDiv(cost, coin.away.basis, away) : cost;
    leftOut.set(id, { cost: stillLeftOut, away: coin.away.basis });
    purchases.set(id, (purchases.get(id) ?? 0n) + cost - stillLeftOut);
  }
  function endPurchases(coin: CoinLedgerState) {
    purchases.delete(coin.asset_id);
    leftOut.set(coin.asset_id, { cost: coin.away.basis, away: coin.away.basis });
  }
  return { onBuy, onSale, onTransfer, amounts };
}

type PnlDetail = "summary" | "portfolio" | "wallet";

function portfolioCost(detail: PnlDetail, state: CoinLedgerState, balance: bigint, accounted: boolean) {
  return detail === "portfolio" && accounted && balance === ledgerBalance(state) ? purchaseCost(state) : {};
}

function figuresOf(state: CoinLedgerState, holding: WalletHolding | undefined, figures: CostBasisFigures,
  accounted: boolean, tracked: bigint, nowMs: number) {
  const realized = accounted && state.realised !== null ? usd(state.realised) : null;
  const unrealized = accounted ? unrealizedPnl(figures, holding, tracked, nowMs) : null;
  return { tracked_balance: tracked.toString(), basis_usd: accounted ? completeBasisUsd(figures) : null,
    realized_usd: realized, unrealized_usd: unrealized, total_usd: sum([realized, unrealized]) };
}

function assetBalancesMatch(history: PnlHistory, balance: bigint, state: CoinLedgerState) {
  return history.settled ? balance === ledgerBalance(state) : balance >= state.tracked;
}

/** Only a known test coin or its original launch quote can exclude a market.
 * Keep unknown launches in the ledger so incomplete history still fails reconciliation. */
function testMarkets(metadata: readonly PnlAssetMetadata[]): ReadonlySet<string> {
  const hidden = new Set<string>();
  for (const item of metadata) {
    const id = item.launch_id ?? item.presale_id;
    if (id && (TEST_SUI_COIN_TYPES.includes(item.coin_type) || (item.quote_type && TEST_SUI_COIN_TYPES.includes(item.quote_type)))) hidden.add(id);
  }
  return hidden;
}

/** The ledger and its launches without the test markets. */
export function pnlMarkets(ledger: CostBasisLedger, metadata: readonly PnlAssetMetadata[]) {
  const hidden = testMarkets(metadata);
  if (!hidden.size) return { ledger, metadata };
  const visible = (id: string) => !hidden.has(id);
  return {
    metadata: metadata.filter(item => visible(item.launch_id ?? item.presale_id!)),
    ledger: {
      ...ledger, rows: ledger.rows.filter(row => visible(row.asset_id)),
      heldAssets: ledger.heldAssets?.filter(visible),
      uncoveredAssets: ledger.uncoveredAssets && new Set([...ledger.uncoveredAssets].filter(visible)),
    },
  };
}

/** `pnlMarkets` for a history whose rows are gone. A launch's state never depends on another's, so it is left out whole. */
export function historyMarkets(history: PnlHistory, metadata: readonly PnlAssetMetadata[]) {
  const hidden = testMarkets(metadata);
  if (!hidden.size) return { history, metadata };
  const visible = (id: string) => !hidden.has(id);
  return {
    metadata: metadata.filter(item => visible(item.launch_id ?? item.presale_id!)),
    history: {
      ...history, book: { ...history.book, coins: new Map([...history.book.coins].filter(([id]) => visible(id))) },
      assetIds: history.assetIds.filter(visible), heldAssets: history.heldAssets.filter(visible),
      unaccounted: new Set([...history.unaccounted].filter(visible)),
    },
  };
}

/** Whether the account ever got the coin by a trade, a claim or a reward, rather than only by somebody sending it. */
function traded({ unknown, tracked, purchased, exits }: CoinLedgerState): boolean {
  return unknown || tracked > 0n || purchased !== 0n || exits?.sold !== 0n;
}

/**
 * Pure accounting shared by the owner and opt-in profile reads. A coin the account was only sent has no result, so it is
 * no row of the record: its $0 with nothing bought would read as a trade that was closed.
 */
export function lifetimePnl(ledger: CostBasisLedger, wallet: WalletHoldings, metadata: readonly PnlAssetMetadata[], nowMs: number, detail: PnlDetail = "summary"): SocialPnl {
  const trades = detail === "wallet" ? walletTrades() : null;
  const history = pnlHistory(ledger, trades ?? undefined);
  const pnl = historyPnl(history, wallet, metadata, nowMs, detail, trades);
  return { ...pnl, assets: pnl.assets.filter(asset =>
    asset.total_usd === null || traded(history.book.coins.get(asset.launch_id ?? asset.presale_id!)!)) };
}

/** A history at these balances and prices. */
export function historyPnl(history: PnlHistory, wallet: WalletHoldings, metadata: readonly PnlAssetMetadata[], nowMs: number,
  detail: PnlDetail = "summary", trades: ReturnType<typeof walletTrades> | null = null): SocialPnl {
  const { book } = history;
  const holdings = new Map(wallet.holdings.map((holding) => [holding.coin_type, holding]));
  const completeness = historyCompleteness(history, wallet);
  const identities = new Set(metadata.map(item => item.launch_id ?? item.presale_id));
  let historyComplete = completeness.all && history.assetIds.every(id => identities.has(id))
    && history.heldAssets.every(id => book.coins.has(id));
  const assets: PnlAsset[] = [];
  for (const item of metadata) {
    const assetId = item.launch_id ?? item.presale_id!;
    const state = book.coins.get(assetId);
    if (!state) continue;
    const holding = holdings.get(item.coin_type);
    const balance = BigInt(holding?.balance ?? "0");
    const tracked = balance < state.tracked ? balance : state.tracked;
    const figures = coinBasisFigures(book, assetId, { balance: tracked.toString(), decimals: item.decimals, price: holding?.price ?? null }, nowMs);
    const matched = assetBalancesMatch(history, balance, state);
    if (!matched) historyComplete = false;
    const accounted = completeness.of(assetId) && matched;
    assets.push({
      ...portfolioCost(detail, state, balance, accounted),
      ...trades?.amounts(state, balance, accounted),
      ...launchIdentity(item), coin_type: item.coin_type, symbol: item.symbol, icon_url: item.icon_url || null,
      ...figuresOf(state, holding, figures, accounted, tracked, nowMs),
    });
  }
  return {
    scope: "indexed_sale_coins", period: "since_launch", assets,
    totals: historyComplete ? {
      realized_usd: sum(assets.map((asset) => asset.realized_usd)),
      unrealized_usd: sum(assets.map((asset) => asset.unrealized_usd)),
      total_usd: sum(assets.map((asset) => asset.total_usd)),
    } : UNKNOWN,
    history_complete: historyComplete, wallet_sync: history.observation ? { ...wallet.sync, ...history.observation } : wallet.sync,
  };
}

/** Why a complete history has no total: each launch without one lacks a fresh price or has a gap. */
export function unknownReasons({ gaps }: PnlHistory, { assets }: SocialPnl): ReadonlySet<HistoryGap | "price"> {
  const reasons = new Set<HistoryGap | "price">();
  for (const asset of assets) {
    if (asset.total_usd !== null) continue;
    const costKnown = asset.realized_usd !== null && asset.basis_usd !== null;
    reasons.add(costKnown ? "price" : gaps.get(asset.launch_id ?? asset.presale_id!)!);
  }
  return reasons;
}

/** The Blast launches named by a wallet's indexed history. */
export function pnlAssetIds(ledger: CostBasisLedger): readonly string[] {
  return [...new Set([...ledger.rows.map((row) => row.asset_id), ...(ledger.heldAssets ?? [])])];
}

/** The Blast launches' coin identities, for the assets a ledger names (Home's traders read the same). */
export async function readPnlAssets(db: ReadableDatabase, ids: readonly string[]): Promise<readonly PnlAssetMetadata[]> {
  if (ids.length === 0) return [];
  return (await db.read<AssetMetadata>(`SELECT presale_id, launch_id, coin_type, symbol, icon_url, decimals::int, quote_type
    FROM ${BLAST_LAUNCH_COINS} c WHERE asset_id = ANY($1::text[]) ORDER BY coin_type`, [ids])).rows;
}

/** Both account scopes use the same receipt cut and a single metadata read. */
export async function readPnlBook(db: ReadableDatabase, addresses: readonly string[], wallet: WalletHoldings, liveMarkets: boolean) {
  const ledger = await readPnlLedger(db, addresses, wallet);
  const metadata = await readPnlAssets(db, pnlAssetIds(ledger));
  return liveMarkets ? pnlMarkets(ledger, metadata) : { ledger, metadata };
}

export async function readLifetimePnl(db: ReadableDatabase, wallets: readonly SocialAccountWallet[], nowMs: number, detail: PnlDetail = "summary", liveMarkets = false): Promise<SocialPnl> {
  const addresses = wallets.map((wallet) => wallet.address);
  const wallet = await readWalletHoldings(db, addresses);
  const { ledger, metadata } = await readPnlBook(db, addresses, wallet, liveMarkets);
  return lifetimePnl(ledger, wallet, metadata, nowMs, detail);
}
