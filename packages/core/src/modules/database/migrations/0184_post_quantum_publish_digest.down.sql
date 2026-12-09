DROP VIEW social_post_quantum_launches;

CREATE VIEW social_post_quantum_launches WITH (security_barrier) AS
SELECT coin_type, published_launch_id, publication #>> '{steps,create_launch,digest}' AS launch_digest
FROM social_launch_drafts
WHERE published_launch_id IS NOT NULL AND publication ? 'postQuantum';

REVOKE ALL ON TABLE social_post_quantum_launches FROM PUBLIC;
GRANT SELECT ON TABLE social_post_quantum_launches TO blast_web, blast_replica;
