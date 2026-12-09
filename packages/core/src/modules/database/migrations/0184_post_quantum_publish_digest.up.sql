-- Keep the existing columns readable while the API rolls out.
CREATE OR REPLACE VIEW social_post_quantum_launches WITH (security_barrier) AS
SELECT coin_type, published_launch_id, publication #>> '{steps,create_launch,digest}' AS launch_digest,
  publication #>> '{steps,publish_coin,digest}' AS publish_digest
FROM social_launch_drafts
WHERE published_launch_id IS NOT NULL AND publication ? 'postQuantum';
