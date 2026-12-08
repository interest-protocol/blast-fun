# Blast docs search for agents

The site advertises `GET /.well-known/search?q={query}` when agent search is configured.
It searches a small set of public Blast guides and responds in Markdown with links to the guides.
Search uses Cloudflare AI Search through its REST API. Production stays on Vercel.

## Set up the pilot

1. In Cloudflare AI Search, create a dedicated managed instance in the `default` namespace.
   Enable vector retrieval and use built-in storage. Leave public access and file summaries off.
   Create an API token for that account with AI Search Edit and Run.
2. Set `BLAST_AGENT_SEARCH_ACCOUNT_ID`, `BLAST_AGENT_SEARCH_INSTANCE`, and
   `BLAST_AGENT_SEARCH_TOKEN` in the shell running the import. From the repository root run
   `node apps/web/scripts/index-agent-search.ts` to check which guides will be imported, then
   `node apps/web/scripts/index-agent-search.ts --upload` to upload them. Wait until the items
   show as indexed in Cloudflare. The same command can retry a partial import of unchanged docs.
3. Set those three variables as server-only environment variables in the production Vercel app.
   Agent search also requires the existing `BLAST_QUOTA_REDIS_URL`,
   `BLAST_REDIS_NAMESPACE`, and `RATE_LIMIT_SUBJECT_PEPPER` setup. The optional
   `BLAST_AGENT_SEARCH_DAILY_CAP` accepts 1 to 30 requests per UTC day, defaulting to 30.
4. After deployment, check the homepage for the `agent:endpoint` meta tag. Query the endpoint
   for joining a presale, planning a bonding curve, and paginating the Partner API. Check the
   links and excerpts against the guides. Use an obviously unrelated query to verify an empty
   result. Check the budget on a preview with its own instance and a cap of 1.

Create a fresh instance to refresh the pilot after the published guides change. Upload and verify
the new corpus before switching the instance setting. This keeps removed or outdated documents out
of the active index. Disable the pilot by removing its token from the deployment environment and
redeploying, which also removes discovery metadata.

## Request cost

The page adds 0 browser requests per second across 10,000 open tabs. Each valid agent request
makes one bounded Redis admission call. Each admitted request makes one Cloudflare call, with
no Sui or database calls. The pilot allows 5 requests per minute and 10 per UTC day per IP and
30 per UTC day overall, or 930 in a 31-day month. Cloudflare can receive all 30 in one second
in a burst, or up to 60 across a UTC day boundary. These are bounds from the configured limits.
Origin and Redis request rates under distributed load are unmeasured.

[Cloudflare pricing](https://developers.cloudflare.com/ai-search/platform/limits-pricing/)
