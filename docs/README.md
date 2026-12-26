# Docs

The code is the docs. A page here says only what code cannot: an owner's ruling and its
reason, a recovery step, or a danger to money or data. Every path a page names must exist
(`scripts/docs-paths.test.mjs`).

## Run and recover

- [Release](deploy/LAUNCH-DEPLOY.md), [workers](deploy/workers.md), [database](database.md),
  [backup and restore](../apps/db-backup/README.md)
- [Latency and capacity](architecture/latency-and-capacity.md), [errors](errors.md)
- [Bot protection](security/bot-protection.md), [page cache](security/page-cache.md)
- [Social worker](social/worker.md), [Telegram agent](../agents/telegram/README.md),
  [analytics](analytics/README.md)
- Load tests: [active users](../apps/web/loadtest/active-users/README.md),
  [wallet HTTP](../apps/web/loadtest/WALLET-HTTP.md)

## Money

- [Launches](launchpad/launch-creation.md): one that lands late, and what a launch costs
- Presales: [claim by hand](presale/runbooks/manual-claim.md),
  [settle, migrate or cancel by hand](presale/runbooks/manual-settle-migrate.md)
- [Prices](admin/prices.md), [boosted coins](social/promoted-coins.md),
  [coin names](social/coin-names.md),
  [referral payments](../packages/core/src/modules/social/referrals/README.md)

## Other rulings and contracts

- [Check mark](admin/verified-mark.md), [taking down a card image](admin/card-images.md),
  [sound](social/audio.md)
- Design: [the board the components come from](design-system/boards/2026-12-02-home-v2/README.md),
  [vesting journeys](vesting/journeys.md), [Home browser tests](../apps/web/e2e/README.md)
- Logos and their licences: [chains](../apps/web/public/blast-ui/chains/README.md),
  [coins](../apps/web/public/blast-ui/coins/README.md)
- Plans: [the gaps with Popular](product/popular-gap-plan.md), bridge in with Mayan
  ([proposal](social/mayan-bridge-in-proposal.md), [plan](social/mayan-bridge-in.md))
- [Partner read API](security/partner-read-api.md),
  [DefiLlama reporting](launchpad/defillama-api-design.md),
  [presale contracts shared with blast-infra](../packages/core/src/modules/presale/contracts/README.md)
