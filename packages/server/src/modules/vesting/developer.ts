// For a Post Quantum coin the worker published the ticket. Only the confirmed
// launch sender is DEV. Missing or conflicting evidence must not name the worker.
// A presale can also lock quote funds. Match its sale token before naming its creator.
export const DEVELOPER = `CASE
  WHEN launch.launches>0 THEN launch.sender
  WHEN coin.coin_type IN (
    SELECT coin_type FROM social_launch_drafts
    WHERE published_launch_id IS NULL AND publication ? 'postQuantum' AND coin_type IS NOT NULL
  ) THEN NULL
  ELSE coalesce(sale.creator,coin.launcher)
END`;
// Dev lacks main's social_post_quantum_launches view. Project the same three
// fields until the migrations converge, then use the view as on main.
export const DEVELOPER_JOINS = `LEFT JOIN chain_read_v1.coins coin ON coin.coin_type=s.coin_type
  LEFT JOIN chain_read_v1.presales sale ON sale.presale_id=s.presale_id AND sale.sale_token=s.coin_type
  LEFT JOIN LATERAL (
    SELECT count(*) AS launches, CASE WHEN count(*)=1 THEN max(tx.sender) END AS sender
    FROM (
      SELECT coin_type, published_launch_id, publication #>> '{steps,create_launch,digest}' AS launch_digest
      FROM social_launch_drafts
      WHERE published_launch_id IS NOT NULL AND publication ? 'postQuantum'
    ) pq
    LEFT JOIN chain_read_v1.transaction_evidence tx ON tx.digest=pq.launch_digest AND tx.success
      AND coin.pool_key='blast_curve:' || pq.published_launch_id
    WHERE pq.coin_type=s.coin_type
  ) launch ON true`;
