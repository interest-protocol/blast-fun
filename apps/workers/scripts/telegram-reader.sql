-- Run as the indexer view owner after 0186. No account reads or signer roles.
BEGIN;
GRANT USAGE ON SCHEMA chain_read_v1 TO blast_telegram;
GRANT SELECT ON chain_read_v1.projection_coverage, chain_read_v1.launch_activity,
  chain_read_v1.activity, chain_read_v1.pools, chain_read_v1.coin_metadata TO blast_telegram;
GRANT EXECUTE ON FUNCTION chain_read_v1.require_cut(text,text,bigint,text,text[]) TO blast_telegram;
COMMIT;
