# Docs

Operator runbooks, cross-service contracts and the product rules that code
alone does not explain. A rule that code can check lives in a lint or a test,
and the reason for it lives in a header comment beside the code. Every path a
doc names must exist (`scripts/docs-paths.test.mjs`).

## Run and release

- [Render services](deploy/RENDER.md), [launch deploy](deploy/LAUNCH-DEPLOY.md),
  [workers](deploy/workers.md), [web build memory](deploy/BUILD-MEMORY.md)
- [Database](database.md), [database runtime and capacity](mission-control/capacity.md)
- Local load tests: [active users](../apps/web/loadtest/active-users/README.md),
  [wallet HTTP](../apps/web/loadtest/WALLET-HTTP.md)
- Test quote coins: [TEST_SUI launches](deploy/TEST-SUI-QUOTES.md),
  [TSUI pricing](deploy/TEST-TSUI-PRICING.md)
- Admin console: [Home feed pins](admin/home-feed-pins.md),
  [check mark](admin/verified-mark.md), [quantum mark](admin/quantum-mark.md),
  [prices](admin/prices.md)
- Runbooks: [treasury residuals](launchpad/runbooks/treasury-residuals.md),
  [manual claim](presale/runbooks/manual-claim.md),
  [manual settle and migrate](presale/runbooks/manual-settle-migrate.md),
  [presale coin registration](presale/runbooks/coin-registration.md),
  [coin metadata and discovery](presale/runbooks/coin-metadata-and-discovery.md)

## Contracts and architecture

- [Errors](errors.md), [backend validation](security/backend-validation.md),
  [latency and capacity](architecture/latency-and-capacity.md)
- [Partner read API](security/partner-read-api.md),
  [DefiLlama reporting API](launchpad/defillama-api-design.md)
- [Page cache](security/page-cache.md), [bot protection](security/bot-protection.md)
- [Live socket protocol](architecture/live-data-delivery.md),
  [continuous coin charts](architecture/continuous-market-data.md)
- [Social package placement](architecture/social-package-placement.md),
  [partner admin operation budget](architecture/admin-operation-budget.md)
- [Glossary map](../GLOSSARY-MAP.md)

## Product areas

- Launchpad: [coin page](launchpad/coin-page.md),
  [launch creation](launchpad/launch-creation.md), [trades](launchpad/trades.md),
  [transactions](launchpad/transactions.md), [migration](launchpad/migration.md),
  [identity](launchpad/identity.md), [social records](launchpad/social.md),
  [search](launchpad/search.md), [telemetry](launchpad/telemetry.md),
  [frontend swap tracking](launchpad/frontend-swap-tracking.md)
- Presale: [web foundation](presale/foundation.md), [gas sponsorship](presale/sponsor.md),
  [outcomes](presale/outcomes.md), [standalone vaults](presale/standalone-vaults.md),
  [the creation fee](social/presale-fee.md)
- Social: [worker](social/worker.md), [competitions](social/competitions.md),
  [trade candles](social/trade-candles.md), [audio](social/audio.md),
  [followers and following](mission-control/profile-connections-ux.md),
  [bridge in](social/mayan-bridge-in.md) and [its proposal](social/mayan-bridge-in-proposal.md)
- [Universal vesting](vesting/universal-vesting.md)
- Analytics: [foundation](analytics/README.md),
  [account ingress](analytics/account-ingress.md),
  [account reporting](analytics/account-reporting.md),
  [public dashboard](analytics/private-dashboard.md),
  [timing dashboard](analytics/timing-dashboard.md)
- [Product decisions](product/grill-me-and-explainable-discovery.md),
  [feature gap plan](product/popular-gap-plan.md),
  [account referrals](../packages/core/src/modules/social/referrals/README.md)
- Web design: [the Home board](design-system/boards/2026-12-02-home-v2/README.md),
  [Home browser specs](../apps/web/e2e/README.md), hosted [coin marks](../apps/web/public/blast-ui/coins/README.md)
  and [chain marks](../apps/web/public/blast-ui/chains/README.md)
