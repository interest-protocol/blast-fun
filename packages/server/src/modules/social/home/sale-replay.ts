import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { exactText } from "@blast/core/lib/exact-amount.ts";
import type { SmartMoneySale, SmartMoneySaleTrade } from "@blast/core/modules/social/contracts/smart-money.ts";
import {
  atomsOf,
  COST_BASIS_KINDS,
  COST_BASIS_ROWS_PER_WALLET,
  createBasisAccumulator,
  usdOf,
  type CostBasisRow,
} from "@blast/core/modules/social/portfolio/cost-book.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { priceCuts, REPLAY_POINTS, REPLAY_TRADES, spread } from "../portfolio/pnl-replay.ts";
import { readShownSale } from "./smart-money.ts";

const KINDS = [...COST_BASIS_KINDS, "pnl_opening_balance", "pnl_opening_commitment"];

type LedgerRow = CostBasisRow & Readonly<{ activity_id: string; timestamp_ms: string }>;

/**
 * $1 wallet, $2 coin, $3-$6 the sale's place on chain, $7 kinds, $8 row bound: the wallet's rows of one coin up to the
 * sale, from the ledger the worker takes the card's cost and profit from. A commitment names its sale, not the coin.
 * Sorting the ledger reads all of it, so the indexes first prove the wallet has fewer rows than the bound; past it the
 * read is empty and the card keeps its cost and sold amount alone.
 */
const LEDGER_COLUMNS = `a.activity_id, a.actor, a.kind, a.accounting_complete, a.checkpoint, a.tx_slot, a.event_slot, a.part,
      a.timestamp_ms::text AS timestamp_ms, a.quote_amount::text AS quote_amount, a.coin_amount::text AS coin_amount,
      a.quote_refund::text AS quote_refund, a.usd_value::text AS usd_value`;
const COIN_ROWS = "a.actor = $1::text AND a.coin_type = $2::text";
const COMMITMENT_ROWS = `a.actor = $1::text AND a.coin_type IS NULL
      AND a.presale_id IN (SELECT p.presale_id FROM chain_read_v1.presales p WHERE p.sale_token = $2::text)`;
const UP_TO_SALE = `a.kind = ANY($7::text[])
      AND (a.checkpoint, a.tx_slot, a.event_slot, a.part) <= ($3::bigint, $4::bigint, $5::bigint, $6::bigint)`;
const SALE_LEDGER_SQL = `SELECT r.*, $2::text AS asset_id, NULL::text AS presale_id FROM (
    SELECT ${LEDGER_COLUMNS} FROM chain_read_v1.blast_pnl_activity a WHERE ${COIN_ROWS} AND ${UP_TO_SALE}
    UNION ALL
    SELECT ${LEDGER_COLUMNS} FROM chain_read_v1.blast_pnl_activity a WHERE ${COMMITMENT_ROWS} AND ${UP_TO_SALE}
  ) r
  WHERE (SELECT count(*) FROM (
    (SELECT 1 FROM chain_read_v1.activity a WHERE ${COIN_ROWS} LIMIT $8)
    UNION ALL
    (SELECT 1 FROM chain_read_v1.activity a WHERE ${COMMITMENT_ROWS} LIMIT $8)
  ) bounded) < $8
  ORDER BY r.checkpoint, r.tx_slot, r.event_slot, r.part, r.activity_id`;
assertChainReadThroughViews(SALE_LEDGER_SQL);

/**
 * Our rule for a round that ended with a crumb left: a buy opens a new round when at most a thousandth of the last one
 * is still held, and that crumb cost at most a thousandth of what the new round paid.
 */
const CRUMB = 1_000n;

/**
 * The trades one sale belongs to: every buy and sale since the wallet last held none of the coin. Null when a buy among
 * them has no price, which a sale with a known profit never has.
 */
export function saleRound(rows: readonly LedgerRow[]): SmartMoneySaleTrade[] | null {
  const trades: SmartMoneySaleTrade[] = [];
  const rounds: { from: number; carried: bigint }[] = [];
  let bought = 0n;
  let held = 0n;
  let basis = 0n;
  let atMs = 0;
  const book = createBasisAccumulator({
    onBuy(_coin, atoms, cost, traded) {
      if (held * CRUMB <= bought) {
        rounds.push({ from: trades.length, carried: basis });
        bought = 0n;
      }
      bought += atoms;
      trades.push({ atMs, side: "buy", presale: !traded, usd: cost === null ? null : exactText({ n: cost, scale: 18 }), amount: atoms.toString() });
    },
    onSale() {},
  });
  for (const row of rows) {
    atMs = Number(row.timestamp_ms);
    book.apply(row);
    const coin = book.coins.get(row.asset_id);
    held = coin?.tracked ?? 0n;
    basis = coin?.basis ?? 0n;
    const atoms = atomsOf(row.coin_amount);
    if (row.kind !== "trade_sell" || !atoms) continue;
    trades.push({ atMs, side: "sell", presale: false, usd: usdOf(row.usd_value) === null ? null : row.usd_value, amount: atoms.toString() });
  }
  const from = rounds.findLast(({ from: start, carried }) => carried * CRUMB <= paidSince(trades, start))?.from;
  const round = trades.slice(from ?? 0);
  return round.some(trade => trade.side === "buy" && trade.usd === null) ? null : round;
}

function paidSince(trades: readonly SmartMoneySaleTrade[], from: number): bigint {
  return trades.slice(from).reduce((sum, trade) => trade.side === "buy" ? sum + (usdOf(trade.usd) ?? 0n) : sum, 0n);
}

const priceOf = (trade: SmartMoneySaleTrade, decimals: number) =>
  trade.usd === null ? null : Number(trade.usd) / Number(trade.amount) * 10 ** decimals;

/** What one sale's card replays. Display only: the card's money is the sale's own cost and profit. */
export async function readSaleReplay(db: ReadableDatabase, sale: string): Promise<SmartMoneySale> {
  const { wallet, coin, decimals } = await readShownSale(db, sale);
  const { rows } = await db.read<LedgerRow>(SALE_LEDGER_SQL, [wallet, coin, ...sale.split(":"), KINDS, COST_BASIS_ROWS_PER_WALLET]);
  const round = saleRound(rows);
  if (rows.at(-1)?.activity_id !== sale || round?.[0]?.side !== "buy" || round.at(-1)!.side !== "sell") throw new SocialRouteError("not_found");
  const trades = round.length > REPLAY_TRADES ? [round[0]!, ...round.slice(1 - REPLAY_TRADES)] : round;
  const start = trades[0]!.atMs;
  const end = trades.at(-1)!.atMs;
  const traded = new Set(trades.map(trade => trade.atMs));
  const times = spread(start, end, REPLAY_POINTS).filter(at => at < end && !traded.has(at));
  const prices = await priceCuts(db, times.map(at => ({ coin, at })));
  const points = [
    ...times.map(at => ({ atMs: at, priceUsd: prices.has(at + coin) ? Number(prices.get(at + coin)) : null })),
    ...trades.map(trade => ({ atMs: trade.atMs, priceUsd: priceOf(trade, decimals) })),
  ].sort((a, b) => a.atMs - b.atMs);
  return { sale, points, trades };
}
