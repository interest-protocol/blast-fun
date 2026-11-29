# Blast web timing dashboard

Import [timing-dashboard.json](timing-dashboard.json) as a private dashboard
and select the stack's Grafana Cloud Logs data source. Preview and production
have separate streams. The dashboard refreshes once a minute.

## Preview and release

Use the web project's server-side environment for `TIMING_DRAIN_SECRET`,
`TIMING_DRAIN_PROJECT_ID`, `TIMING_LOKI_URL`, `TIMING_LOKI_USER`, and
`TIMING_LOKI_TOKEN`. Set the URL and user from the stack's Loki connection
details. Use a stack-scoped `logs:write` token. The reader's Prometheus
credential serves a different purpose. Keep preview and production configuration
under the release owner's control.

Configure the Vercel project drain for **Logs**, **JSON**, and only the
**Lambda** source. Use a single 100% sampling rule for the chosen environment and
the path prefix `/api/launchpad/market/timing`. Set the delivery URL to
`/api/launchpad/observability/timing-drain` on the deployment and use the same signature
secret as the receiver. The receiver also checks the exact path and configured
project. Send only batches containing Blast timing data to Loki. One request
to Loki carries the full projected batch. Vercel prices the drain by the volume
of its log envelope. At 10,000 tabs the two timing streams can reach about 33.3
browser POSTs/s together. At 1–2 KB per forwarded log, Vercel delivery is
estimated at $1.50–$3/day. [Vercel Drains](https://vercel.com/docs/drains/using-drains)

Use a preview deployment first. Exercise an initial and a soft navigation on
Home, Bonding, a bonding coin, a presale, a sale with a pool and a graduated coin.
Use a protected preview's automation bypass header only in its drain
configuration. Check that a signed test delivery returns 200, a wrong signature
returns 403, and Grafana Explore returns fresh samples with the `preview`
label. Pull the dashboard up with Environment set to preview and check that
relevant panels populate. Trigger a sampled view that leaves while loading and
a sampled deliberate interaction to cover both cases. After releasing, repeat
a short check under `production` and record the time, counts, signs of ingestion,
and dashboard link. Pause the drain if delivery fails or the volume exceeds
the agreed budget. [Vercel signature guidance](https://vercel.com/docs/drains/security)
[Grafana Loki queries](https://grafana.com/docs/loki/latest/query/metric_queries/)

The page report is sampled once per route visit and sent once when the route
changes or the sampled tab hides. A view that leaves before its first viewport
settles emits a count without a ready-time sample. Visible age uses the oldest
source timestamp seen on screen and the device's wall clock. Interaction is
the slowest event-to-paint duration observed for that route in the current
window. Vercel Speed Insights continues to measure standard document-wide INP.
[Event Timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming)
