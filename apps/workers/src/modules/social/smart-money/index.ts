import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import {
  COST_BASIS_KINDS,
  createBasisAccumulator,
  usdOf,
  type CostBasisRow,
} from "@blast/core/modules/social/portfolio/cost-book.ts";
import { readStepCursor, writeStepCursor, type SocialWorkerStep } from "../worker/steps.ts";

type Trade = CostBasisRow & {
  previous_change: string | null;
  balance_after: string;
  inventory_covered: boolean;
  activity_id: string;
  checkpoint: string;
  tx_slot: string;
  event_slot: string;
  part: string;
  timestamp_ms: string;
  digest: string;
  venue: string | null;
  quote_type: string | null;
};
type Position = {
  actor: string;
  coin_type: string;
  first_ms: string;
  last_checkpoint: string;
  expected: string;
  reconciled: boolean;
  tracked: string;
  basis: string;
  unknown: boolean;
  realised: string | null;
  committed: string;
  paid: string;
  unpriced: boolean;
  buys: number;
  sells: number;
  wins: number;
  losses: number;
};
type Cursor = {
  first: string;
  deployment: string;
  after: readonly string[];
  ready: boolean;
  asOfMs: number;
};

class SmartMoneyHistoryError extends Error {
  override readonly name = "SmartMoneyHistoryError";
}

const NAME = "smart-money";
const PAGE = 1000;
const END_OF_CHECKPOINT = "9223372036854775807";
const key = (actor: string, coin: string) => actor + "|" + coin;

// Read the original PnL period, including unknown opening balances and commitments.
// Synthetic opening rows share a cursor, so activity_id breaks ties. Process all
// origins here. Eligibility (including a later migration) is checked at read time.
const LEDGER = `SELECT a.activity_id, a.actor, coalesce(a.coin_type, (SELECT p.sale_token FROM chain_read_v1.presales p WHERE p.presale_id=a.presale_id)) AS asset_id,
    a.previous_change,a.balance_after::text,a.inventory_covered,
    a.presale_id, a.kind, a.accounting_complete, a.checkpoint, a.tx_slot, a.event_slot, a.part,
    a.timestamp_ms, a.digest, a.venue, a.quote_type, a.quote_amount::text, a.coin_amount::text,
    a.quote_refund::text, a.usd_value::text
  FROM chain_read_v1.blast_pnl_inventory a
  WHERE a.checkpoint BETWEEN $1 AND $6
    AND (a.checkpoint,a.tx_slot,a.event_slot,a.part,a.activity_id) > ($1::bigint,$2::bigint,$3::bigint,$4::bigint,$5::text)
    AND a.kind = ANY($8::text[])
    AND (a.coin_type IS NOT NULL OR EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.presale_id=a.presale_id))
  ORDER BY a.checkpoint,a.tx_slot,a.event_slot,a.part,a.activity_id LIMIT $7`;

function resume(row: Trade, existing?: Position) {
  const book = createBasisAccumulator();
  const state: Position = existing
    ? { ...existing }
    : {
        actor: row.actor,
        coin_type: row.asset_id,
        first_ms: row.timestamp_ms,
        last_checkpoint: row.checkpoint,
        expected: row.balance_after,
        reconciled: true,
        tracked: "0",
        basis: "0",
        unknown: false,
        realised: "0",
        committed: "0",
        paid: "0",
        unpriced: false,
        buys: 0,
        sells: 0,
        wins: 0,
        losses: 0,
      };
  const coin = {
    asset_id: row.asset_id,
    tracked: BigInt(state.tracked),
    received: 0n, // Its ledger holds trades only; coins somebody sent leave the position unreconciled.
    away: { atoms: 0n, basis: 0n, unknown: false },
    locked: { atoms: 0n, basis: 0n, unknown: false }, // Its rows never say a claim is vested.
    purchased: null, // This projection does not persist lifetime purchase totals.
    basis: BigInt(state.basis),
    unknown: state.unknown,
    exits: null, // Exit totals belong to portfolio reads. This projection stores individual sales.
    realised: state.realised === null ? null : BigInt(state.realised),
  };
  book.coins.set(row.asset_id, coin);
  const commitment = book.walletKey({ ...row, presale_id: null });
  book.commitments.set(commitment, {
    quote: BigInt(state.committed),
    usd: BigInt(state.paid),
    unpriced: state.unpriced,
  });
  return { state, book, coin, commitment };
}

function applyRow(entry: ReturnType<typeof resume>, row: Trade) {
  const { state, book, coin } = entry;
  // Check a checkpoint only after its final row, even across a page boundary.
  // A movement between two ledger checkpoints is an unexplained transfer.
  if (state.last_checkpoint !== row.checkpoint) {
    if (BigInt(state.expected) !== coin.tracked || Number(row.previous_change) > Number(state.last_checkpoint)) {
      state.reconciled = false;
    }
    state.last_checkpoint = row.checkpoint;
    state.expected = row.balance_after;
  }
  if (!row.inventory_covered) state.reconciled = false;
  // The accumulator holds one wallet and one sale token. Venue fills can
  // omit the presale id, including on the first row after a restart.
  const oversold = row.kind === "trade_sell" && row.coin_amount !== null && BigInt(row.coin_amount) > coin.tracked;
  const booked = book.apply({ ...row, presale_id: null }) ?? null;
  // The book counts the bought part of a sale; this projection scores whole sales only.
  const profit = oversold ? null : booked;
  if (oversold) coin.realised = null;
  const missingAmount = (row.kind === "trade_buy" || row.kind === "trade_sell") && row.coin_amount === null;
  if (!row.accounting_complete || missingAmount) {
    coin.realised = null;
    // A known disposal can empty an uncertain lot. A missing quantity cannot prove that.
    coin.unknown = missingAmount || coin.tracked > 0n;
  }
  if (row.kind !== "trade_sell" && row.kind !== "trade_buy") return null;
  const sell = row.kind === "trade_sell";
  if (sell) state.sells++;
  else state.buys++;
  return tradeRow(row, row.accounting_complete && !missingAmount ? profit : null, entry);
}

function tradeRow(row: Trade, profit: bigint | null, { state, coin }: ReturnType<typeof resume>) {
  const sell = row.kind === "trade_sell";
  const proceeds = usdOf(row.usd_value);
  const cost = profit !== null && proceeds !== null ? proceeds - profit : null;
  // No entry basis means no meaningful multiple or winning sale.
  if (sell && (cost === null || cost <= 0n)) coin.realised = null;
  const known = cost !== null && cost > 0n;
  if (known && profit !== null) {
    if (profit > 0n) state.wins++;
    if (profit < 0n) state.losses++;
  }
  return {
    activity_id: row.activity_id,
    chain_position: row.activity_id.split(":"),
    actor: row.actor,
    coin_type: row.asset_id,
    timestamp_ms: row.timestamp_ms,
    digest: row.digest,
    venue: row.venue,
    side: sell ? "sell" : "buy",
    coin_amount: row.coin_amount,
    quote_type: row.quote_type,
    quote_amount: row.quote_amount,
    usd_value: row.usd_value,
    cost: known ? cost.toString() : null,
    profit: known ? profit?.toString() : null,
  };
}

export function projectTrades(rows: readonly Trade[], previous: readonly Position[]) {
  const saved = new Map(previous.map((p) => [key(p.actor, p.coin_type), p]));
  const books = new Map<string, ReturnType<typeof resume>>();
  const trades = [];
  for (const row of rows) {
    if (!row.asset_id || !row.actor) throw new SmartMoneyHistoryError("Missing smart money ledger identity");
    const id = key(row.actor, row.asset_id);
    const entry = books.get(id) ?? resume(row, saved.get(id));
    books.set(id, entry);
    const trade = applyRow(entry, row);
    if (trade) trades.push(trade);
  }
  const positions = [...books.values()].map(({ state, book, coin, commitment }) => {
    const funding = book.commitments.get(commitment)!;
    return {
      ...state,
      tracked: coin.tracked.toString(),
      basis: coin.basis.toString(),
      unknown: coin.unknown,
      realised: coin.realised?.toString() ?? null,
      committed: funding.quote.toString(),
      paid: funding.usd.toString(),
      unpriced: funding.unpriced,
    };
  });
  return { positions, trades };
}

async function store(tx: ModuleTransaction<"social">, rows: Trade[]) {
  const pairs = rows.map((row) => ({ actor: row.actor, coin_type: row.asset_id }));
  const existing = await tx.read<Position>(
    `SELECT s.* FROM social_smart_positions s
    JOIN (SELECT DISTINCT actor, coin_type FROM jsonb_to_recordset($1::jsonb) AS k(actor text,coin_type text)) k
    USING (actor,coin_type)`,
    [JSON.stringify(pairs)],
  );
  const { positions, trades } = projectTrades(rows, existing.rows);
  await tx.write(
    "social_smart_positions",
    `INSERT INTO social_smart_positions
    SELECT * FROM jsonb_populate_recordset(NULL::social_smart_positions, $1::jsonb)
    ON CONFLICT (actor,coin_type) DO UPDATE SET tracked=excluded.tracked, basis=excluded.basis,
      last_checkpoint=excluded.last_checkpoint, expected=excluded.expected, reconciled=excluded.reconciled,
      unknown=excluded.unknown, realised=excluded.realised, committed=excluded.committed,
      paid=excluded.paid, unpriced=excluded.unpriced, buys=excluded.buys, sells=excluded.sells, wins=excluded.wins, losses=excluded.losses`,
    [JSON.stringify(positions)],
  );
  if (trades.length)
    await tx.write(
      "social_smart_trades",
      `INSERT INTO social_smart_trades
    SELECT * FROM jsonb_populate_recordset(NULL::social_smart_trades, $1::jsonb)`,
      [JSON.stringify(trades)],
    );
}

export const smartMoneyStep: SocialWorkerStep = {
  name: NAME,
  pipeline: "market",
  requiredPipelines: ["market", "presale"],
  async run(tx, bounds) {
    if (!bounds) return {};
    const cursor = await readStepCursor<Cursor>(tx, NAME);
    const {
      rows: [period],
    } = await tx.read<{ first: string; deployment: string }>(
      `SELECT first_checkpoint::text AS first, deployment_fingerprint AS deployment
       FROM chain_read_v1.blast_pnl_period CROSS JOIN chain_read_v1.watermark`,
    );
    if (!period) return {};
    if (
      cursor &&
      (period.first !== cursor.first ||
        period.deployment !== cursor.deployment ||
        Number(cursor.after[0]) > bounds.checkpoint)
    ) {
      throw new SmartMoneyHistoryError("Smart money history changed, rebuild required");
    }
    const after = cursor?.after ?? [String(BigInt(period.first) - 1n), "-1", "-1", "-1", ""];
    // LIMIT on the union in blast_pnl_activity sorts the entire remaining history.
    // Probe the activity primary key first so only one page of checkpoints is priced.
    const {
      rows: [edge],
    } = await tx.read<{ checkpoint: string }>(
      `SELECT checkpoint FROM chain_read_v1.activity WHERE checkpoint BETWEEN $1 AND $2
       ORDER BY checkpoint OFFSET $3 LIMIT 1`,
      [Number(after[0]) + (cursor?.after[1] === END_OF_CHECKPOINT ? 1 : 0), bounds.checkpoint, PAGE],
    );
    const through = edge ? Number(edge.checkpoint) : bounds.checkpoint;
    const { rows } = await tx.read<Trade>(LEDGER, [
      ...after,
      through,
      PAGE + 1,
      [...COST_BASIS_KINDS, "pnl_opening_balance", "pnl_opening_commitment"],
    ]);
    const finished = rows.length <= PAGE;
    const ready = finished && through === bounds.checkpoint;
    const page = rows.slice(0, PAGE);
    if (page.length) await store(tx, page);
    const last = page.at(-1);
    // Advance over empty checkpoints too. A partial batch is never a published score.
    const next: Cursor = {
      ...period,
      ready,
      asOfMs: ready ? bounds.timestampMs : Number(last?.timestamp_ms ?? cursor?.asOfMs ?? 0),
      after: finished
        ? [String(through), END_OF_CHECKPOINT, "0", "0", ""]
        : [last!.checkpoint, last!.tx_slot, last!.event_slot, last!.part, last!.activity_id],
    };
    await writeStepCursor(tx, NAME, next);
    return {};
  },
};
