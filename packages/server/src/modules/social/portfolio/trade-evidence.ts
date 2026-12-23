import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { bcs } from "@mysten/sui/bcs";
import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import strategy from "./strategy-vault.mainnet.json" with { type: "json" };
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

const mainnet = getBlastDeployment("mainnet");
const { launchpad, cetusClmm } = mainnet.packages;
const CURVE = `${launchpad.originalPackageId}::events`;
const SWAP = `${cetusClmm?.originalPackageId}::pool::SwapEvent`;

// The strategy vault and its venue witness are separate Move packages from
// the SDK's launch vault. Pin their original event origins, as in Blast Infra.
const vault = strategy.vault.originalPackageId;
const witness = strategy.blast.originalPackageId;
if (strategy.chainIdentifier !== mainnet.chainIdentifier || !isSuiAddress(vault) || !isSuiAddress(witness) || vault === witness) {
  throw new Error("Invalid mainnet strategy vault deployment");
}
const VAULT = `${vault}::vault`;
const strategyKey = bcs.struct("StrategyKey", { venue: bcs.string(), quote: bcs.string() }).serialize({
  venue: `${witness.slice(2)}::blast::BlastWitness`,
  quote: SUI_COIN_TYPE.slice(2),
});
const STRATEGY = `decode('${strategyKey.toHex()}', 'hex')`;

// The receipt publisher proves one net buy and, optionally, one exact fee row.
// Exclude that row before pagination or per-wallet caps. A scalar lookup keeps
// PostgreSQL from building a hash of every wallet's fees. No match means no fee.
export const EXCLUDE_BUY_FEE = `NOT (a.kind = 'trade_sell' AND a.event_slot = 4294967295 AND (
  SELECT true FROM chain_read_v1.blast_pnl_trade_evidence f
  WHERE f.kind = 'trade_buy' AND (f.checkpoint, f.tx_slot, f.owner, f.coin_type, f.digest, f.fee_part)
    = (a.checkpoint, a.tx_slot, a.actor, a.coin_type, a.digest, a.part)
) IS TRUE)`;

// The other rows (o) and the pool swaps (d) of the same coin in the transaction of the row a.
const SAME_TRADE = "(o.actor, o.timestamp_ms, o.checkpoint, o.tx_slot, o.coin_type) = (a.actor, a.timestamp_ms, a.checkpoint, a.tx_slot, a.coin_type)";
const SAME_SWAP = "(d.checkpoint, d.tx_slot, d.coin_type) = (a.checkpoint, a.tx_slot, a.coin_type)";

// The transaction's pool swaps of the coin that no trade row of the wallet stands for yet.
const UNCLAIMED_SWAPS = `chain_read_v1.dex_swap_volume d WHERE ${SAME_SWAP} AND NOT EXISTS (
      SELECT FROM chain_read_v1.activity o WHERE ${SAME_TRADE} AND o.kind IN ('trade_buy','trade_sell') AND o.event_slot = d.event_slot)`;

// Nobody else received more than 1% of the row's coins, the most a route takes as its fee.
const COINS_STAYED = `(
    SELECT coalesce(sum(m.received - m.sent), 0) <= a.coin_amount * 0.01 FROM chain_read_v1.blast_pnl_receipt_movements m
    WHERE (m.checkpoint, m.tx_slot, m.coin_type) = (a.checkpoint, a.tx_slot, a.coin_type) AND m.owner <> a.actor AND m.received > m.sent)`;

// Owner rule (2026-12-23): whoever signs a swap is its buyer or seller, at the swap's own price, on
// every venue. An order's fill is signed by a keeper, an opening delivery or a vault execution by
// someone else: those count only from the wallet's own evidence. A row read from balance changes (no
// event slot, or part 1 and up of the event it was matched to) needs two more facts. The pool shows its
// swap: a gift sent while unstaking SUI is not a sale. And the coins stayed with the wallet: buying 100
// and passing 90 on is not buying 10 for the price of 100.
export const SIGNED_TRADE = `a.kind IN ('trade_buy','trade_sell') AND a.actor = a.tx_sender AND a.quote_amount > 0
  AND (a.event_slot <> 4294967295 OR EXISTS (SELECT FROM ${UNCLAIMED_SWAPS}))
  AND ((a.event_slot <> 4294967295 AND a.part = 0) OR ${COINS_STAYED})`;

// The coin's own pool swap behind a row read from balance changes: the one of the event it was matched
// to, else the only one left when no other such row could stand for it. Coins shared with someone else
// did not cost this wallet the swap's dollars.
const POOL_SWAP_USD = `CASE WHEN a.kind NOT IN ('trade_buy','trade_sell') OR (a.event_slot <> 4294967295 AND a.part = 0) THEN NULL
  WHEN NOT ${COINS_STAYED} THEN NULL
  WHEN a.event_slot <> 4294967295 THEN (SELECT d.usd_value FROM chain_read_v1.dex_swap_volume d WHERE ${SAME_SWAP} AND d.event_slot = a.event_slot)
  WHEN NOT EXISTS (
    SELECT FROM chain_read_v1.activity o WHERE ${SAME_TRADE} AND (o.kind = 'trade_unresolved'
      OR (o.kind IN ('trade_buy','trade_sell') AND o.event_slot = 4294967295 AND o.part <> a.part))
  ) THEN (SELECT min(d.usd_value) FROM ${UNCLAIMED_SWAPS} HAVING count(*) = 1) END`;

// Beside a swap event, a balance row without dollars that repeats the event's payment is not a trade: it
// is what the route kept of the coin, or what the transaction sent on to another wallet. Scalar lookups,
// here and below, keep PostgreSQL from hashing every trade when a whole market is read.
const leftoverSql = (size: string) => `(a.event_slot = 4294967295 AND a.usd_value IS NULL AND (
  SELECT true FROM chain_read_v1.activity o WHERE ${SAME_TRADE} AND o.kind IN ('trade_buy','trade_sell')
    AND o.event_slot < 4294967295 AND (o.quote_type, o.quote_amount) = (a.quote_type, a.quote_amount)${size}
  LIMIT 1) IS TRUE)`;
export const ROUTE_LEFTOVER = leftoverSql("");

// The wallet's receipts prove what this very row was paid.
const OWN_PAYMENT = `(SELECT true FROM chain_read_v1.blast_pnl_receipt_settlements p
  WHERE (p.checkpoint, p.tx_slot, p.event_slot, p.part) = (a.checkpoint, a.tx_slot, a.event_slot, a.part) LIMIT 1) IS TRUE`;

// A leftover of at most 1% of its swap is the route's fee, which no list shows as a sale. A larger one may
// have been sold for something the rows do not say, and one with a payment of its own was sold.
export const ROUTE_FEE = `(${leftoverSql(" AND a.coin_amount <= o.coin_amount * 0.01")} AND NOT ${OWN_PAYMENT})`;

// The transaction also swapped the coin outside the rows: two or more such swaps leave an unresolved row,
// and a single one shows in its pool.
const SWAPPED_ELSEWHERE = `((SELECT true FROM chain_read_v1.activity o WHERE ${SAME_TRADE} AND o.kind = 'trade_unresolved' LIMIT 1) IS TRUE
  OR (SELECT true FROM ${UNCLAIMED_SWAPS} LIMIT 1) IS TRUE)`;

// A coin's counts and sums leave out a larger leftover too: buying 100 and sending them on is one buy and
// no sale. It stays when it may be a sale: paid on its own, or beside a swap the rows do not show.
export const UNSOLD_LEFTOVER = `(${ROUTE_FEE} OR (${ROUTE_LEFTOVER} AND NOT ${OWN_PAYMENT} AND NOT ${SWAPPED_ELSEWHERE}))`;

// An unresolved row stands for two or more pool swaps of the coin in one transaction. It hides nothing
// when their dollars add up to the trades beside it: a swap the other way would count twice against them.
// Half a percent leaves room for the route's fee.
export const ADDED_UP_UNRESOLVED = `(a.kind = 'trade_unresolved' AND (
  SELECT count(d.usd_value) = count(*) AND abs(sum(d.usd_value) - beside.usd) <= beside.usd * 0.005
  FROM (SELECT sum(o.usd_value) AS usd FROM chain_read_v1.activity o WHERE ${SAME_TRADE} AND o.kind IN ('trade_buy','trade_sell')) beside
  JOIN chain_read_v1.dex_swap_volume d ON ${SAME_SWAP} GROUP BY beside.usd)) IS TRUE`;

// Its two swaps are worth the same to the cent: the coin went in and out again. Of a wallet that held none
// of it, that is the route passing through.
export const PASSED_THROUGH = `(a.kind = 'trade_unresolved' AND (
  SELECT count(*) = 2 AND count(d.usd_value) = 2 AND max(d.usd_value) - min(d.usd_value) < 0.01
  FROM chain_read_v1.dex_swap_volume d WHERE ${SAME_SWAP})) IS TRUE`;

// The trade's own USD stamp prices its quote at that trade (Pyth when the quote has a feed, otherwise
// the quote's pinned SUI pool times SUI Pyth, as trades, charts and market caps use). A stamp read from
// balance changes is missing when more than two coins moved (paying USDC for a coin bought with SUI), and
// counts whatever else the wallet sent of the quote. The pool swap's dollars stand in when it is missing or
// more than 2% from them.
export const SWAP_USD = `(SELECT CASE WHEN a.usd_value IS NULL OR abs(a.usd_value - pool.usd) > pool.usd * 0.02
  THEN pool.usd ELSE a.usd_value END FROM (SELECT ${POOL_SWAP_USD} AS usd) pool)`;

// A wallet settlement in a quote with no oracle price has no USD value. Value its settled amount
// at the swap's price per quote atom, in the same quote coin only.
export const SETTLED_AT_STAMP_USD = `coalesce(CASE WHEN a.quote_amount > 0 AND s.quote_type = a.quote_type
  THEN trim_scale(trunc(a.usd_value * s.quote_amount / a.quote_amount, 18)) END, ${POOL_SWAP_USD})`;

/** A row's dollars: the proven payment (b or s) where one is stored, else the swap's own price. */
export const TRADE_USD = `(CASE WHEN b.checkpoint IS NOT NULL THEN b.usd_value
  WHEN s.checkpoint IS NOT NULL THEN coalesce(s.usd_value, ${SETTLED_AT_STAMP_USD}) ELSE ${SWAP_USD} END)`;

// The two evidence sources are disjoint and unique by transaction. Bind both
// primary keys before joining so a wallet read never scans the historical book.
export function transactionEvidence(source: "a" | "d") {
  return `LEFT JOIN LATERAL (
    SELECT e.* FROM chain_read_v1.blast_pnl_trade_evidence e
    WHERE (e.checkpoint, e.tx_slot) = (${source}.checkpoint, ${source}.tx_slot)
    LIMIT 1
  ) b`;
}

export const TRADE_EVIDENCE_JOIN = `${transactionEvidence("a")} ON a.kind = b.kind
  AND (b.owner, b.coin_type, b.digest, b.event_slot, b.part)
    = (a.actor, a.coin_type, a.digest, a.event_slot, a.part)`;

/** The proven payments of the trade a: b, exact evidence; s, a receipt's settlement. */
export const TRADE_PAYMENT_JOINS = `${TRADE_EVIDENCE_JOIN}
  LEFT JOIN chain_read_v1.blast_pnl_receipt_settlements s
    ON (s.checkpoint, s.tx_slot, s.event_slot, s.part) = (a.checkpoint, a.tx_slot, a.event_slot, a.part)`;

// Keep the market tape intact. A vault operator signs the trade, but the
// vault owns both legs. Older indexers also inferred an opposite balance
// trade. Only pair that exact mirror with its native event. Never infer
// custody from a missing movement, an event name or a signer alone.
// The published SUI strategy key is two BCS TypeNames (85 and 74 bytes).
// A position starts with vault ID, strategy key and launch ID. A pair buy
// can convert SUI first, so its curve quote need not itself be SUI.
// Bind Filled.tokens to Bought.meme_out_net (bytes 49-56), after fees.
const VAULT_RECEIPT = `(
  SELECT true
  FROM (
    SELECT e.events FROM chain_read_v1.transaction_evidence e
    WHERE e.digest = a.digest AND e.checkpoint = a.checkpoint AND e.sender = a.actor AND e.success
    LIMIT 1
  ) tx
  CROSS JOIN LATERAL (
    SELECT a.event_slot AS slot, a.kind WHERE a.venue = 'blast_curve' AND a.event_slot IN (0,1) AND a.part = 0
    UNION ALL
    SELECT n.event_slot, n.kind FROM chain_read_v1.activity n
    WHERE a.event_slot = 4294967295 AND a.part = 1 AND n.venue = 'blast_curve'
      AND n.event_slot IN (0,1) AND n.part = 0 AND n.kind IN ('trade_buy','trade_sell') AND n.kind <> a.kind
      AND (n.checkpoint,n.tx_slot,n.digest,n.actor,n.coin_type,n.quote_type,n.coin_amount,n.quote_amount)
        = (a.checkpoint,a.tx_slot,a.digest,a.actor,a.coin_type,a.quote_type,a.coin_amount,a.quote_amount)
  ) n
  CROSS JOIN LATERAL (
    SELECT tx.events->n.slot::int AS trade, tx.events->(n.slot::int+1) AS position_event, tx.events->-1 AS last_event
  ) ev
  CROSS JOIN LATERAL (
    SELECT decode(trade->>'bcs','base64') AS curve, decode(position_event->>'bcs','base64') AS pos,
      decode(last_event->>'bcs','base64') AS fill
  ) bytes
  WHERE substring(pos,33,161) = ${STRATEGY} AND substring(pos,194,32) = substring(curve,1,32)
    AND CASE WHEN n.kind = 'trade_sell' THEN
      n.slot = 0 AND jsonb_array_length(tx.events) = 2 AND length(curve) = 104
      AND trade->>'eventType' = '${CURVE}::Sold<' || a.coin_type || ',' || a.quote_type || '>'
      AND ((position_event->>'eventType' = '${VAULT}::PositionSold<' || a.coin_type || '>' AND length(pos) = 233)
        OR (position_event->>'eventType' = '${VAULT}::PositionReduced<' || a.coin_type || '>' AND length(pos) = 249))
    ELSE
      (n.slot = 0 OR tx.events->0->>'eventType' = '${SWAP}')
      AND jsonb_array_length(tx.events) = n.slot + 3 AND length(curve) = 112
      AND trade->>'eventType' = '${CURVE}::Bought<' || a.coin_type || ',' || a.quote_type || '>'
      AND position_event->>'eventType' = '${VAULT}::PositionOpened<' || a.coin_type || '>' AND length(pos) = 233
      AND last_event->>'eventType' = '${VAULT}::Filled<' || a.coin_type || '>' AND length(fill) = 337
      AND substring(fill,1,32) = substring(pos,1,32) AND substring(fill,41,32) = substring(curve,1,32)
      AND substring(fill,137,161) = substring(pos,33,161) AND substring(fill,113,8) = substring(curve,49,8)
    END
  LIMIT 1
) IS TRUE`;

// Check cheap selectors and indexed movement keys before reading any event
// payload. Missing coverage or contradictory wallet evidence keeps the row.
export const WALLET_ACTIVITY = `${EXCLUDE_BUY_FEE} AND CASE
  WHEN a.kind IN ('trade_buy','trade_sell') AND (
    (a.venue = 'blast_curve' AND a.event_slot IN (0,1) AND a.part = 0)
    OR (a.event_slot = 4294967295 AND a.part = 1)
  ) THEN CASE
    WHEN (SELECT true FROM chain_read_v1.blast_pnl_receipt_movements m
      WHERE (m.owner,m.coin_type,m.checkpoint,m.tx_slot) = (a.actor,a.coin_type,a.checkpoint,a.tx_slot) LIMIT 1) IS TRUE THEN true
    WHEN (SELECT true FROM chain_read_v1.blast_pnl_receipt_coverage c
      WHERE c.coin_type = a.coin_type AND a.checkpoint BETWEEN c.first_checkpoint AND c.through_checkpoint LIMIT 1) IS NOT TRUE THEN true
    WHEN (SELECT true FROM chain_read_v1.blast_pnl_receipt_settlements s
      WHERE (s.checkpoint,s.tx_slot) = (a.checkpoint,a.tx_slot) LIMIT 1) IS TRUE THEN true
    WHEN (SELECT true FROM chain_read_v1.blast_pnl_trade_evidence b
      WHERE (b.checkpoint,b.tx_slot) = (a.checkpoint,a.tx_slot) LIMIT 1) IS TRUE THEN true
    ELSE NOT ${VAULT_RECEIPT}
  END
  ELSE true END`;
