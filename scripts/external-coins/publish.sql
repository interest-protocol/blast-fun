-- Incoming is a complete, verified archive through the exclusive checkpoint.
-- Stage first, then acquire the same two fences as blast-infra/src/writer.rs.
BEGIN;
SET LOCAL search_path = pg_catalog, blast_infra, pg_temp;
SET LOCAL lock_timeout = '120s';
SET LOCAL statement_timeout = '125s';
SELECT pg_advisory_xact_lock(8969530460712791609);
SET LOCAL lock_timeout = '1500ms';
SELECT pg_advisory_xact_lock(-2825784393113623028);
SET LOCAL statement_timeout = '15s';

DO $$
DECLARE
  tip bigint;
  target record;
  saved jsonb;
  next_state jsonb;
  latest numeric;
  denom constant numeric := 340282366920938463463374607431768211456;
  bar record;
  name text;
  interval_ms bigint;
  closing bigint;
  affected integer;
  archive_part bigint;
  candle_table text;
  matches boolean;
BEGIN
  SELECT timestamp_ms INTO STRICT tip FROM chain_read_v1.projection_coverage
    WHERE network='mainnet' AND pipeline='market' AND fault_checkpoint IS NULL
      AND checkpoint >= (SELECT max(stop)-1 FROM pg_temp.listing);
  IF EXISTS (SELECT FROM pg_temp.listing l WHERE NOT EXISTS (
    SELECT FROM configured_priced_coins p WHERE l.coin=p.coin_type AND p.venue='cetus'
      AND 'cetus:'||p.pool_id=l.primary_key AND p.coin_decimals=l.decimals
      AND p.quote_type IN ('0x2::sui::SUI','0x'||lpad('2',64,'0')||'::sui::SUI')
  )) THEN RAISE EXCEPTION 'indexer configuration mismatch'; END IF;

  FOR target IN SELECT * FROM pg_temp.listing ORDER BY pool_key LOOP
    -- A live suffix may already exist. Never replace a trade or conceal conflicting data.
    IF EXISTS (
      SELECT FROM tracked_pool_trades t LEFT JOIN pg_temp.incoming i
        USING(pool_key,checkpoint,tx_slot,event_slot,part)
      WHERE t.pool_key=target.pool_key AND t.checkpoint<target.stop
        AND t.payload IS DISTINCT FROM i.payload
    ) THEN RAISE EXCEPTION 'archive differs from indexed history'; END IF;
    SELECT state INTO saved FROM pool_candle_state WHERE pool_key=target.pool_key FOR UPDATE;
    IF saved IS NOT NULL AND (saved->>'version')::int IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'unexpected candle state';
    END IF;
    INSERT INTO tracked_pool_trades(pool_key,checkpoint,tx_slot,event_slot,part,payload)
      SELECT pool_key,checkpoint,tx_slot,event_slot,part,payload FROM pg_temp.incoming
      WHERE pool_key=target.pool_key ON CONFLICT (pool_key,checkpoint,tx_slot,event_slot,part) DO NOTHING;
    GET DIAGNOSTICS affected = ROW_COUNT;
    RAISE NOTICE 'inserted % trades for %', affected, target.pool_key;
    -- Include any post-snapshot trades in the boundary candles. Check every join before writing.
    IF EXISTS (
      SELECT FROM (SELECT payload, lag(payload) OVER (ORDER BY checkpoint,tx_slot,event_slot,part) prev
        FROM tracked_pool_trades WHERE pool_key=target.pool_key) t
      WHERE payload->>'coin' IS DISTINCT FROM target.coin OR payload->>'volume_usd' IS NULL
        OR (payload->>'timestamp_ms')::bigint > tip
        OR (prev IS NOT NULL AND ((prev->>'timestamp_ms')::bigint > (payload->>'timestamp_ms')::bigint
          OR prev#>>'{venue_swap,after_sqrt_price}' IS DISTINCT FROM payload#>>'{venue_swap,before_sqrt_price}'))
    ) THEN RAISE EXCEPTION 'incomplete trade or discontinuous boundary'; END IF;
    next_state := '{"version":1,"minute":null,"day":null}'::jsonb;
    -- Many pre-journal buckets can close on the same first retained checkpoint.
    -- Reserve distinct parts across both intervals, including previously stored bars.
    SELECT coalesce(max(part),-1)+1 INTO archive_part FROM (
      SELECT max(part) part FROM candles_1m WHERE pool_key=target.pool_key AND tx_slot=0 AND event_slot=0
      UNION ALL
      SELECT max(part) part FROM candles_1d WHERE pool_key=target.pool_key AND tx_slot=0 AND event_slot=0
    ) parts;
    FOREACH interval_ms IN ARRAY ARRAY[60000,86400000] LOOP
      name := CASE interval_ms WHEN 60000 THEN 'minute' ELSE 'day' END;
      candle_table := CASE interval_ms WHEN 60000 THEN 'candles_1m' ELSE 'candles_1d' END;
      FOR bar IN
        WITH ticks AS (
          SELECT (payload->>'timestamp_ms')::bigint/interval_ms*interval_ms bucket,
            (payload#>>'{venue_swap,before_sqrt_price}')::numeric pre,
            (payload#>>'{venue_swap,after_sqrt_price}')::numeric post,
            payload, checkpoint,tx_slot,event_slot,part
          FROM tracked_pool_trades WHERE pool_key=target.pool_key
        )
        SELECT bucket,(array_agg(pre ORDER BY checkpoint,tx_slot,event_slot,part))[1] op,
          max(post) hi,min(post) lo,(array_agg(post ORDER BY checkpoint DESC,tx_slot DESC,event_slot DESC,part DESC))[1] cl,
          sum((payload->>'meme_amount')::numeric) meme,sum((payload->>'quote_amount')::numeric) quote,
          sum((payload->>'volume_usd')::numeric) usd,count(*) FILTER (WHERE payload->>'side'='buy') buys,
          count(*) FILTER (WHERE payload->>'side'='sell') sells,count(*) n,max(checkpoint) last_cp
        FROM ticks GROUP BY bucket ORDER BY bucket
      LOOP
        bar.hi := greatest(bar.hi,bar.op);
        bar.lo := least(bar.lo,bar.op);
        latest := bar.cl*bar.cl;
        IF bar.bucket+interval_ms > tip THEN
          next_state := jsonb_set(next_state, ARRAY[name], jsonb_build_object(
            'bucket_start',bar.bucket,'open',ARRAY[(bar.op*bar.op)::text,denom::text],
            'close',ARRAY[latest::text,denom::text],'high',ARRAY[(bar.hi*bar.hi)::text,denom::text],
            'low',ARRAY[(bar.lo*bar.lo)::text,denom::text],'volume_meme',bar.meme::text,
            'volume_quote',bar.quote::text,'volume_usd',trim_scale(bar.usd*1e18)::text,
            'buys',bar.buys,'sells',bar.sells,'trades',bar.n));
        ELSE
          SELECT checkpoint INTO STRICT closing FROM checkpoint_journal
            WHERE timestamp_ms >= bar.bucket+interval_ms ORDER BY timestamp_ms,checkpoint LIMIT 1;
          IF closing <= bar.last_cp THEN RAISE EXCEPTION 'invalid candle close'; END IF;
          -- Preserve the live close cursor on a partially filled boundary candle.
          EXECUTE format('INSERT INTO blast_infra.%I AS old
            (pool_key,bucket_start,open,high,low,close,volume_meme,volume_quote,volume_usd,buys,sells,trades,
             checkpoint,tx_slot,event_slot,part)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,0,$14)
            ON CONFLICT(pool_key,bucket_start) DO UPDATE SET open=excluded.open,high=excluded.high,
              low=excluded.low,volume_meme=excluded.volume_meme,volume_quote=excluded.volume_quote,
              volume_usd=excluded.volume_usd,buys=excluded.buys,sells=excluded.sells,trades=excluded.trades
            WHERE old.trades<excluded.trades AND old.close=excluded.close AND old.checkpoint=excluded.checkpoint',
            candle_table)
          USING target.pool_key,bar.bucket,div(bar.op*bar.op*1e36,denom)*1e-36,
            div(bar.hi*bar.hi*1e36,denom)*1e-36,div(bar.lo*bar.lo*1e36,denom)*1e-36,
            div(latest*1e36,denom)*1e-36,bar.meme,bar.quote,bar.usd,bar.buys,bar.sells,bar.n,closing,
            archive_part;
          EXECUTE format('SELECT (open,high,low,close,volume_meme,volume_quote,volume_usd,buys,sells,trades,checkpoint)
              IS NOT DISTINCT FROM ($3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
            FROM blast_infra.%I WHERE pool_key=$1 AND bucket_start=$2', candle_table)
          INTO STRICT matches
          USING target.pool_key,bar.bucket,div(bar.op*bar.op*1e36,denom)*1e-36,
            div(bar.hi*bar.hi*1e36,denom)*1e-36,div(bar.lo*bar.lo*1e36,denom)*1e-36,
            div(latest*1e36,denom)*1e-36,bar.meme,bar.quote,bar.usd,bar.buys,bar.sells,bar.n,closing;
          IF NOT matches THEN RAISE EXCEPTION 'candle archive differs'; END IF;
          archive_part := archive_part + 1;
        END IF;
      END LOOP;
    END LOOP;
    next_state := next_state || jsonb_build_object('close',ARRAY[latest::text,denom::text]);
    IF saved IS NOT NULL AND saved->'close' IS DISTINCT FROM next_state->'close' THEN
      RAISE EXCEPTION 'writer close differs';
    END IF;
    IF affected > 0 THEN
      INSERT INTO pool_candle_state(pool_key,state) VALUES(target.pool_key,next_state)
        ON CONFLICT(pool_key) DO UPDATE SET state=excluded.state;
    ELSIF saved IS DISTINCT FROM next_state THEN
      RAISE EXCEPTION 'open candle archive differs';
    END IF;
    IF (SELECT count(*) FROM tracked_pool_trades WHERE pool_key=target.pool_key)
        <> (SELECT coalesce(sum(trades),0) FROM candles_1m WHERE pool_key=target.pool_key)
        + coalesce((next_state#>>'{minute,trades}')::bigint,0)
      OR (SELECT count(*) FROM tracked_pool_trades WHERE pool_key=target.pool_key)
        <> (SELECT coalesce(sum(trades),0) FROM candles_1d WHERE pool_key=target.pool_key)
        + coalesce((next_state#>>'{day,trades}')::bigint,0)
    THEN RAISE EXCEPTION 'candle reconciliation failed'; END IF;
  END LOOP;
END $$;
COMMIT;
