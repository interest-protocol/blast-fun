-- Run after 0186 with grant options for the schema, views and function.
-- If owners differ, have the schema owner grant USAGE before running this
-- as the view owner. PostgreSQL may only warn on a missing grant option.
BEGIN;
DO $$
BEGIN
  IF NOT has_schema_privilege('blast_telegram', 'chain_read_v1', 'USAGE') THEN
    GRANT USAGE ON SCHEMA chain_read_v1 TO blast_telegram;
    IF NOT has_schema_privilege('blast_telegram', 'chain_read_v1', 'USAGE') THEN
      RAISE EXCEPTION 'The chain_read_v1 schema owner must grant USAGE to blast_telegram';
    END IF;
  END IF;
END
$$;
GRANT SELECT ON chain_read_v1.projection_coverage, chain_read_v1.launch_activity,
  chain_read_v1.activity, chain_read_v1.pools, chain_read_v1.coin_metadata,
  chain_read_v1.listed_coins TO blast_telegram;
GRANT SELECT (origin_id, origin_kind, meme_type, quote_type, created_checkpoint, created_tx_slot,
  created_event_slot, created_timestamp_ms, created_tx_digest) ON chain_read_v1.vaults TO blast_telegram;
GRANT EXECUTE ON FUNCTION chain_read_v1.require_cut(text,text,bigint,text,text[]) TO blast_telegram;
COMMIT;
