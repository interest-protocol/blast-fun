import { coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { accepts, QSUI, qsuiFeed } from "./qsui.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { BUY_MIN_USD, priority, progress, project, type Post, type Row, type State, type Trade } from "./events.ts";

export type Tx = ModuleTransaction<"telegram">;
export type Feed = "dry-run" | "live" | "general" | "community" | "qsui-live" | "qsui-dry-run";
export type Identity = { fingerprint: string; launchpad: string; logoHost?: string };

// Limit by whole checkpoints so a page never splits a launch, a migration or
// a multi-trade transaction. Native tape trades keep the chain event position.
// Residual venue trades have their own positions and no curve reserve.
// A presale vault proves migration on the same market watermark as its trades.
// Its origin ID is the sale page key, independent of the venue used for a buy.
const PRESALE_VAULT = `origin_kind='presale' AND quote_type <> ALL($5::text[])`;
const EVENTS = `SELECT concat_ws(':',lpad(e.checkpoint::text,19,'0'),lpad(e.tx_slot::text,10,'0'),
    lpad(e.event_slot::text,10,'0'),lpad(e.part::text,10,'0')) AS source,
    e.timestamp_ms::text AS ms, p.pool_id AS launch, e.presale_id IS NOT NULL AS presale, m.symbol, m.icon_url AS logo, e.event, e.opening,
    e.reserve, p.graduation_target::text AS target, e.side, e.amount, q.symbol AS quote,
    e.quote_type AS "quoteType", q.decimals, e.usd, e.actor, e.digest, e.venue, e.cap,
    e.coin_atoms AS "coinAtoms", m.decimals AS "coinDecimals", p.coin_type AS "coinType", e.burn
  FROM (
    SELECT checkpoint,tx_slot,event_slot,part,coalesce(l.timestamp_ms,t.timestamp_ms) AS timestamp_ms,
      coalesce(t.digest,l.tx_digest) AS digest,t.actor,t.venue,t.coin_atoms,t.cap,
      l.launch,coalesce(l.presale_id,t.presale_id) AS presale_id,l.event,l.opening,l.reserve,l.burn,
      t.coin_type,t.side,t.amount,t.quote_type,t.usd
    FROM (
      SELECT checkpoint,tx_slot,event_slot,part,timestamp_ms,tx_digest,payload->>'launch_id' AS launch,NULL::text AS presale_id,
        split_part(split_part(event_type,'::',3),'<',1) AS event,
        coalesce((payload->>'opening_round_ms')::numeric > 0,false) AS opening,
        payload->>'real_quote_reserve' AS reserve,
        payload->>'pending_burn' AS burn
      FROM chain_read_v1.launch_activity
      WHERE checkpoint > $1 AND checkpoint <= $2 AND timestamp_ms >= $3
        AND split_part(event_type,'<',1) = ANY($4::text[])
      UNION ALL
      SELECT created_checkpoint,created_tx_slot,created_event_slot,0,created_timestamp_ms,
        created_tx_digest,NULL,origin_id,'Migrated',false,NULL,NULL
      FROM chain_read_v1.vaults
      WHERE created_checkpoint > $1 AND created_checkpoint <= $2 AND created_timestamp_ms >= $3
        AND ${PRESALE_VAULT}
    ) l FULL JOIN (
      SELECT checkpoint,tx_slot,event_slot,part,timestamp_ms,coin_type,presale_id,kind AS side,
        quote_amount::text AS amount,quote_type,
        digest,actor,venue,coin_amount::text AS coin_atoms,market_cap_usd::text AS cap,
        (${tradeUsdSql("a")})::text AS usd
      FROM chain_read_v1.activity a
      WHERE checkpoint > $1 AND checkpoint <= $2 AND timestamp_ms >= $3
        AND product='market' AND kind IN ('trade_buy','trade_sell')
    ) t USING (checkpoint,tx_slot,event_slot,part)
  ) e
  JOIN LATERAL (
    SELECT candidates.*,count(*) OVER () AS matches FROM (
      SELECT pool_id,coin_type,graduation_target FROM chain_read_v1.pools
      WHERE e.presale_id IS NULL AND venue='blast_curve' AND pool_key='blast_curve:' || e.launch
        AND created_checkpoint <= e.checkpoint AND (e.coin_type IS NULL OR coin_type=e.coin_type)
      UNION ALL
      SELECT pool_id,coin_type,graduation_target FROM chain_read_v1.pools
      WHERE e.launch IS NULL AND e.presale_id IS NULL AND venue='blast_curve' AND coin_type=e.coin_type
        AND created_checkpoint <= e.checkpoint
      UNION ALL
      SELECT origin_id,meme_type,NULL FROM chain_read_v1.vaults
      WHERE e.launch IS NULL AND origin_id=e.presale_id AND ${PRESALE_VAULT}
        AND (e.event='Migrated' OR meme_type=e.coin_type)
        AND (created_checkpoint,created_tx_slot,created_event_slot) <= (e.checkpoint,e.tx_slot,e.event_slot)
    ) candidates
  ) p ON p.matches=1
  LEFT JOIN chain_read_v1.coin_metadata m ON m.coin_type=p.coin_type
  LEFT JOIN chain_read_v1.coin_metadata q ON q.coin_type=e.quote_type
  WHERE ($6::text IS NULL OR (p.coin_type=$6 AND p.pool_id=$7 AND e.presale_id IS NULL))
  ORDER BY e.checkpoint,e.tx_slot,e.event_slot,e.part`;

export async function market(tx: Tx, identity: Identity) {
  const { rows: [cut] } = await tx.read<{ checkpoint: string; timestamp_ms: string; checkpoint_digest: string; first_checkpoint: string }>(
    `SELECT checkpoint,timestamp_ms,checkpoint_digest,first_checkpoint
     FROM chain_read_v1.projection_coverage WHERE pipeline='market'`);
  if (!cut?.checkpoint_digest) throw new Error("telegram.market_unavailable");
  await tx.read("SELECT chain_read_v1.require_cut('mainnet',$1,$2,$3,ARRAY['market'])",
    [identity.fingerprint, cut.checkpoint, cut.checkpoint_digest]);
  return { checkpoint: Number(cut.checkpoint), ms: Number(cut.timestamp_ms), first: Number(cut.first_checkpoint) };
}

async function priorStates(tx: Tx, feed: Feed, rows: Row[], checkpoint: number, boughtType: string) {
  const ids = [...new Set(rows.map((row) => row.launch))];
  const saved = await tx.read<State & { launch: string }>(
    "SELECT launch,peak,progress,graduated FROM telegram_launches WHERE feed=$1 AND launch=ANY($2)", [feed, ids]);
  const states = new Map<string, State>(saved.rows.map((row) => [row.launch, row]));
  // Only for curves already running when we first connected. Seed their
  // historical high before treating a recross as a new milestone.
  const existing = new Set(rows.filter((row) => !row.presale && !states.has(row.launch) && row.event !== "Migrated").map((row) => row.launch));
  for (const row of rows) if (row.event === "LaunchCreated") existing.delete(row.launch);
  if (existing.size) {
    const peaks = await tx.read<{ launch: string; reserve: string; target: string }>(
      `SELECT p.pool_id AS launch, p.graduation_target::text AS target,
        max((a.payload->>'real_quote_reserve')::numeric)::text AS reserve
       FROM chain_read_v1.pools p JOIN chain_read_v1.launch_activity a
        ON a.payload->>'launch_id'=p.pool_id AND a.checkpoint >= p.created_checkpoint
        AND a.timestamp_ms >= p.created_at_ms
       WHERE p.venue='blast_curve' AND p.pool_id=ANY($1) AND a.checkpoint <= $2
        AND split_part(a.event_type,'<',1)=$3 GROUP BY p.pool_id,p.graduation_target`,
      [[...existing], checkpoint, boughtType]);
    for (const row of peaks.rows) states.set(row.launch, { peak: progress(row.reserve, row.target) ?? 0, progress: 0, graduated: false });
  }
  return states;
}

export async function collect(tx: Tx, feed: Feed, identity: Identity, checkpoint: number, ms: number, end: number) {
  const types = ["Bought", "Sold", "LaunchCreated", "Migrated", "OpeningRoundDelivered"]
    .map((kind) => `${identity.launchpad}::events::${kind}`);
  const coin = qsuiFeed(feed) ? QSUI : undefined;
  const { rows } = await tx.read<Row>(EVENTS, [checkpoint, end, ms, types, TEST_SUI_COIN_TYPES,
    coin?.coinType ?? null, coin?.launch ?? null]);
  if (!rows.length) return 0;
  if (coin) {
    for (const row of rows) {
      row.symbol = "QSUI";
      if (row.quoteType) row.quote = coinDisplayAlias(row.quoteType)?.symbol ?? row.quote;
    }
  }
  const states = await priorStates(tx, feed, rows, checkpoint, types[0]);
  const posts = project(rows, states, identity.logoHost).filter(post => accepts(feed, post));
  const launches = [...states].map(([launch, state]) => ({ ...state, launch }));
  await tx.write("telegram_launches", `INSERT INTO telegram_launches(feed,launch,peak,progress,graduated)
    SELECT $1,launch,peak,progress,graduated FROM jsonb_to_recordset($2::jsonb)
      AS s(launch text,peak int,progress int,graduated boolean)
    ON CONFLICT (feed,launch) DO UPDATE SET peak=excluded.peak,progress=excluded.progress,graduated=excluded.graduated`,
    [feed, JSON.stringify(launches)]);
  if (posts.length) await tx.write("telegram_posts", `INSERT INTO telegram_posts(feed,source,launch,event_ms,priority,post)
    SELECT $1,post->>'source',post->>'launch',(post->>'ms')::bigint,priority,post
    FROM jsonb_to_recordset($2::jsonb) AS s(priority int,post jsonb)
    ON CONFLICT (feed,source) DO NOTHING`,
    [feed, JSON.stringify(posts.map((post) => ({ post, priority: priority(post) })))]);
  return posts.length;
}

// A burn post only carries its own sale. Sum every sale burn of the launch up
// to that sale, so the card can show the running total. Skip it on any doubt.
export async function addBurnTotal(tx: Tx, post: Post, launchpad: string) {
  const { burn } = post;
  const position = post.source.split(":").map(Number);
  if (post.kind !== "burn" || !burn || position.length !== 4 || !position.every(Number.isSafeInteger)) return;
  const { rows: [row] } = await tx.read<{ total: string | null }>(
    `SELECT sum((payload->>'pending_burn')::numeric)::text AS total
     FROM chain_read_v1.launch_activity
     WHERE payload->>'launch_id'=$1 AND split_part(event_type,'<',1)=$2
       AND payload->>'pending_burn' ~ '^[0-9]+$'
       AND (checkpoint,tx_slot,event_slot,part) <= ($3,$4,$5,$6)`,
    [post.launch, `${launchpad}::events::Sold`, ...position]);
  // Never show a total smaller than the sale that is being announced.
  if (row?.total && /^[1-9]\d*$/.test(row.total) && BigInt(row.total) >= BigInt(burn.atoms)) burn.total = row.total;
}

// Only enrich the one fresh trade selected for delivery. Bound the indexed
// window and suppress incomplete totals instead of treating missing USD as zero.
export async function addDay(tx: Tx, post: Post) {
  const { trade, coinType, ms } = post;
  if (!coinType || !trade?.source || trade.side === "fill") return;
  const position = trade.source.split(":");
  const { rows } = await tx.read<NonNullable<Trade["day"]>>(
    `SELECT CASE WHEN count(usd)=count(*) THEN sum(usd)::text END AS volume,
       count(*) FILTER (WHERE kind='trade_buy' AND usd >= ${BUY_MIN_USD} AND NOT fill)::int AS buys,
       coalesce(bool_or(kind='trade_buy' AND actor=$8 AND digest<>$9 AND usd >= ${BUY_MIN_USD} AND NOT fill),false) AS repeat
     FROM (
       SELECT ${tradeUsdSql("a")} AS usd, kind, actor, digest,
         a.presale_id IS NULL AND EXISTS (SELECT 1 FROM chain_read_v1.launch_activity l
           WHERE l.payload->>'launch_id'=$10 AND l.timestamp_ms=a.timestamp_ms
             AND (l.checkpoint,l.tx_slot,l.event_slot,l.part)=(a.checkpoint,a.tx_slot,a.event_slot,a.part)
             AND split_part(split_part(l.event_type,'::',3),'<',1)='OpeningRoundDelivered') AS fill
       FROM chain_read_v1.activity a
       WHERE coin_type=$1 AND timestamp_ms > $2 AND timestamp_ms <= $3
         AND (checkpoint,tx_slot,event_slot,part) <= ($4,$5,$6,$7)
         AND product='market' AND kind IN ('trade_buy','trade_sell')
         AND ${post.presale ? `presale_id=$10 AND (checkpoint,tx_slot,event_slot) >= (
           SELECT created_checkpoint,created_tx_slot,created_event_slot FROM chain_read_v1.vaults
           WHERE origin_id=$10 AND origin_kind='presale' AND meme_type=$1)` : "presale_id IS NULL"}
       LIMIT 10001
     ) recent HAVING count(*) BETWEEN 1 AND 10000`,
    [coinType, ms - 86_400_000, ms, ...position, trade.actor ?? null, post.digest ?? null, post.launch]);
  trade.day = rows[0];
}
