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
 */
const LEDGER_COLUMNS = `a.activity_id, a.actor, a.kind, a.accounting_complete, a.checkpoint, a.tx_slot, a.event_slot, a.part,
      a.timestamp_ms::text AS timestamp_ms, a.quote_amount::text AS quote_amount, a.coin_amount::text AS coin_amount,
      a.quote_refund::text AS quote_refund, a.usd_value::text AS usd_value`;
const LEDGER_ROWS = `a.actor = $1::text AND a.kind = ANY($7::text[])
      AND (a.checkpoint, a.tx_slot, a.event_slot, a.part) <= ($3::bigint, $4::bigint, $5::bigint, $6::bigint)`;
const SALE_LEDGER_SQL = `SELECT r.*, $2::text AS asset_id, NULL::text AS presale_id FROM (
    SELECT ${LEDGER_COLUMNS} FROM chain_read_v1.blast_pnl_activity a
    WHERE a.coin_type = $2::text AND ${LEDGER_ROWS}
    UNION ALL
    SELECT ${LEDGER_COLUMNS} FROM chain_read_v1.blast_pnl_activity a
    WHERE a.coin_type IS NULL AND a.presale_id IN (SELECT p.presale_id FROM chain_read_v1.presales p WHERE p.sale_token = $2::text)
      AND ${LEDGER_ROWS}
  ) r
  ORDER BY r.checkpoint, r.tx_slot, r.event_slot, r.part, r.activity_id LIMIT $8`;
assertChainReadThroughViews(SALE_LEDGER_SQL);

/** Less than a thousandth of what the round bought is left over by a full exit, not a position (our rule). */
const LEFTOVER = 1_000n;

/**
 * The trades one sale belongs to: every buy and sale since the wallet last held none of the coin. Null when a buy among
 * them has no price, which a sale with a known profit never has.
 */
export function saleRound(rows: readonly LedgerRow[]): SmartMoneySaleTrade[] | null {
  let round: SmartMoneySaleTrade[] = [];
  let bought = 0n;
  let held = 0n;
  let unpriced = false;
  let atMs = 0;
  const book = createBasisAccumulator({
    onBuy(_coin, atoms, cost, traded) {
      if (held * LEFTOVER <= bought) {
        round = [];
        bought = 0n;
        unpriced = false;
      }
      bought += atoms;
      if (cost === null) unpriced = true;
      else round.push({ atMs, side: "buy", presale: !traded, usd: exactText({ n: cost, scale: 18 }), amount: atoms.toString() });
    },
    onSale() {},
  });
  for (const row of rows) {
    atMs = Number(row.timestamp_ms);
    book.apply(row);
    held = book.coins.get(row.asset_id)?.tracked ?? 0n;
    const atoms = atomsOf(row.coin_amount);
    if (row.kind !== "trade_sell" || !atoms || usdOf(row.usd_value) === null) continue;
    round.push({ atMs, side: "sell", presale: false, usd: row.usd_value!, amount: atoms.toString() });
  }
  return unpriced ? null : round;
}

const priceOf = (trade: SmartMoneySaleTrade, decimals: number) => Number(trade.usd) / Number(trade.amount) * 10 ** decimals;

/** What one sale's card replays. Display only: the card's money is the sale's own cost and profit. */
export async function readSaleReplay(db: ReadableDatabase, sale: string): Promise<SmartMoneySale> {
  const { wallet, coin, decimals } = await readShownSale(db, sale);
  const { rows } = await db.read<LedgerRow>(SALE_LEDGER_SQL, [wallet, coin, ...sale.split(":"), KINDS, COST_BASIS_ROWS_PER_WALLET]);
  const round = saleRound(rows);
  // Past the row bound the ledger ends before the sale.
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
