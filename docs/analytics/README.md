# Analytics

**Account collection and account reporting stay off** (`ANALYTICS_ACCOUNT_ACTIVITY_ENABLED`,
`ANALYTICS_ACCOUNT_REPORTING_ENABLED`) until the owner approves how long we keep the data, how
an erased or merged account is handled, who holds the keys and roles, and a test of the effect
on product speed.

- The warehouse is a new, empty database of its own. Never apply
  `apps/workers/src/modules/analytics/warehouse.sql` or its migrations to the product database,
  and never through `db:migrate`.
- Wallets and accounts are stored as keyed hashes, each with its own key. Changing a key means a
  new warehouse: old and new hashes never match, and people would be counted twice.
- The public dashboard in `apps/web/analytics/` is its own Vercel project with Git deployments
  off. Deploy it by hand, after the backend report it reads is live.

## Page timing

Vercel sends timing logs to our API, which passes them to Grafana Cloud. Two parts live only in
those dashboards:

- **Vercel log drain:** Logs, JSON, Lambda source only, path prefix
  `/api/launchpad/market/timing`, delivered to `/api/launchpad/observability/timing-drain`.
  Vercel bills by volume, so pause the drain if it goes over budget.
- **Grafana:** import [timing-dashboard.json](timing-dashboard.json) by hand after a change.
