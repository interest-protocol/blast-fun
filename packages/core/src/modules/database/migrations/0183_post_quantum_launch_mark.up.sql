CREATE INDEX social_launch_drafts_post_quantum_coin_idx
  ON social_launch_drafts (coin_type)
  WHERE published_launch_id IS NOT NULL AND publication ? 'postQuantum';

-- Public provenance only. Replica readers do not have access to launch drafts.
CREATE VIEW social_post_quantum_launches WITH (security_barrier) AS
SELECT coin_type, published_launch_id, publication #>> '{steps,create_launch,digest}' AS launch_digest
FROM social_launch_drafts
WHERE published_launch_id IS NOT NULL AND publication ? 'postQuantum';

REVOKE ALL ON TABLE social_post_quantum_launches FROM PUBLIC;
GRANT SELECT ON TABLE social_post_quantum_launches TO blast_web, blast_replica;

CREATE TABLE social_launch_post_quantum_quota (
  utc_day date PRIMARY KEY,
  used integer NOT NULL CHECK (used BETWEEN 1 AND 10),
  accounts jsonb NOT NULL
);
REVOKE ALL ON TABLE social_launch_post_quantum_quota FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE social_launch_post_quantum_quota TO blast_web;
