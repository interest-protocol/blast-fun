// Never rank only a prefix of a large market. A partial result would bias both
// the eligible denominator and the entry/exit prices.
const MAX_FILLS = 50_000;
const MAX_POSITIONS = 50_000;

export const LEVEL_INPUT = `candidates AS MATERIALIZED (
  SELECT actor, activity_id, digest, timestamp_ms, chain_position, side, venue, quote_type, coin_amount, quote_amount
  FROM social_smart_trades WHERE coin_type=$1 AND EXISTS (SELECT FROM assets WHERE coin_type=$1)
  LIMIT ${MAX_FILLS + 1}
), scoped_positions AS MATERIALIZED (
  SELECT p.* FROM (SELECT DISTINCT actor FROM candidates) c
  JOIN social_smart_positions p USING(actor)
  WHERE (SELECT count(*) FROM candidates) <= ${MAX_FILLS}
  LIMIT ${MAX_POSITIONS + 1}
),`;

export const LEVEL_ACTORS = `SELECT DISTINCT actor FROM scoped_positions
  WHERE (SELECT count(*) FROM scoped_positions) <= ${MAX_POSITIONS}`;

// A recent fill names its trader the way the public feed does: the wallet, the fill's activity id
// (`SmartMoneyFill.position`) and its digest. Every member already passed the feed's sharing check
// (`scores` applies `SHARED` on the same primary snapshot the feed's `publish` reads), so a wallet the
// feed would hide is never a member and none of its fills reach `recent` or the totals.
function cohort(group: "smart" | "top") {
  return `json_build_object(
    'wallets', (SELECT count(*) FROM members WHERE ${group}),
    'totals', ARRAY(SELECT json_build_object(
      'side', side, 'venue', venue, 'quote', quote_type, 'amount', sum(coin_amount)::text,
      'quoteAmount', sum(quote_amount)::text, 'fills', count(*))
      FROM fills WHERE ${group} GROUP BY side, venue, quote_type ORDER BY side, venue, quote_type),
    'recent', ARRAY(SELECT json_build_object(
      'side', side, 'venue', venue, 'quote', quote_type, 'amount', coin_amount::text,
      'quoteAmount', quote_amount::text, 'timestampMs', timestamp_ms,
      'wallet', actor, 'position', activity_id, 'digest', digest)
      FROM fills WHERE ${group} ORDER BY timestamp_ms DESC, chain_position DESC LIMIT 80)
  )`;
}

// Use the same public wallet boundary, reconciliation checks and worker cut as
// the leaderboard. A loss elsewhere can disqualify Smart Money but never
// changes a wallet's realized rank on this coin. Include full exits.
// `smart` is whether a `scores` row `s` is Smart Money (`smart-money.ts` `smartSql`).
export function levelOutput(smart: string): string {
  return `, winners AS (
    SELECT h.actor, row_number() OVER (ORDER BY h.realised DESC, h.actor) AS place,
      count(*) OVER () AS population
    FROM holdings h JOIN scores s USING (actor)
    WHERE h.coin_type=$1 AND h.complete AND h.realised>0 AND h.sells>0
  ), members AS MATERIALIZED (
    SELECT s.actor, ${smart} AS smart, coalesce(w.place <= (w.population+9)/10,false) AS top
    FROM scores s LEFT JOIN winners w USING(actor)
  ), fills AS MATERIALIZED (
    SELECT t.*, m.smart, m.top FROM candidates t JOIN members m USING(actor)
    WHERE (m.smart OR m.top) AND t.coin_amount>0 AND t.quote_amount>0
  )
  SELECT cut.ms AS "asOfMs", cut.checkpoint, json_build_object(
    'coin',$1::text, 'profitable',(SELECT count(*) FROM winners),
    'smart',${cohort("smart")}, 'top',${cohort("top")}
  ) AS levels FROM cut WHERE (SELECT count(*) FROM candidates) <= ${MAX_FILLS}
    AND (SELECT count(*) FROM scoped_positions) <= ${MAX_POSITIONS}
    AND NOT EXISTS (SELECT FROM chain_read_v1.coin_unavailable WHERE coin_type=$1 AND scope='balances')`;
}
