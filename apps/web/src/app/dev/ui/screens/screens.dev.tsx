import type { CatalogExample, KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";

import * as Chart from "./Chart.dev.tsx";
import { CoinActivityOnPage, CoinActivityTabs } from "./CoinActivityTabs.dev.tsx";
import { CoinPriceRow } from "./CoinPriceRow.dev.tsx";
import { CoinRiskWarning } from "./CoinRisk.dev.tsx";
import { FoundationsHome } from "./Foundations.dev.tsx";
import { CoinHolderServices, SaleHolderServices, SaleHolderTableServices } from "./HolderServices.dev.tsx";
import * as Launch from "./Launch.dev.tsx";
import * as Markets from "./Markets.dev.tsx";
import { SignalsDemo } from "./Signals.dev.tsx";
import { PageError } from "./PageError.dev.tsx";
import * as Presale from "./Presale.dev.tsx";
import styles from "./screens.module.css";

/**
 * Feature screens built from app components outside `blast-ui`, for states the live site
 * rarely shows. They render at `/dev/ui/frame/<id>` like the Blast UI catalog, are listed on
 * `/dev/ui`, and `scripts/check-catalog-render.mjs` mounts each one in Chromium.
 */
function screen(component: string, file: string, examples: readonly KitExample[]): CatalogExample[] {
  return examples.map((example) => ({ ...example, source: { component, path: `src/app/dev/ui/screens/${file}`, layer: "screen" } }));
}

export const screenExamples: readonly CatalogExample[] = [
  ...screen("Foundations", "Foundations.dev.tsx", [
    { id: "foundations-home", title: "Home theme and type", frame: "desktop", height: 900, render: () => <FoundationsHome /> },
  ]),
  ...screen("CoinPriceRow", "CoinPriceRow.dev.tsx", [
    { id: "coin-price-row", title: "Coin page: the price arrives, then a trade", frame: "both", height: 900, render: () => <CoinPriceRow /> },
  ]),
  ...screen("Markets", "Markets.dev.tsx", [
    { id: "markets-home", title: "Home lanes", frame: "desktop", height: 900, render: () => <Markets.MarketsHome /> },
    { id: "markets-home-snapshot", title: "Home snapshot, 14 Dec 2026", frame: "desktop", height: 900, render: () => <Markets.MarketsHomeSnapshot /> },
    { id: "markets-graduated-rows", title: "Graduated rows with links", frame: "desktop", render: () => <Markets.MarketsGraduatedRows /> },
    { id: "markets-untraded-row", title: "Untraded row", frame: "desktop", render: () => <Markets.MarketsUntradedRow /> },
    { id: "markets-home-phone", title: "Home on a phone", frame: "phone", height: 844, render: () => <Markets.MarketsHomePhone /> },
    { id: "markets-coin", title: "Coin header", frame: "desktop", render: () => <Markets.MarketsCoin /> },
    { id: "markets-coin-price-refreshing", title: "Coin price refreshing", frame: "desktop", render: () => <Markets.MarketsCoinPrice state="refreshing" /> },
    { id: "markets-coin-price-delayed", title: "Coin price delayed", frame: "desktop", render: () => <Markets.MarketsCoinPrice state="delayed" /> },
    { id: "markets-coin-price-ready", title: "Coin price ready", frame: "desktop", render: () => <Markets.MarketsCoinPrice state="ready" /> },
    { id: "markets-thesis-box", title: "Thesis box", frame: "both", render: () => <Markets.MarketsThesisBox typed="bullish" /> },
    { id: "markets-thesis-box-empty", title: "Thesis box, nothing typed", frame: "both", render: () => <Markets.MarketsThesisBox head="Why are you in?" /> },
    { id: "markets-thesis-box-long", title: "Thesis box, too long", frame: "both", render: () => <Markets.MarketsThesisBox typed="long" /> },
    { id: "markets-thesis-box-failed", title: "Thesis box, a post that failed", frame: "both", render: () => <Markets.MarketsThesisBox typed="bullish" failure="Couldn’t connect. Try again." /> },
    { id: "markets-thesis-box-commit", title: "Thesis box on a commitment, too long", frame: "both", render: () => <Markets.MarketsThesisBox typed="long" head="Why are you in?" commit /> },
    { id: "markets-thesis-own-trade", title: "Add a thesis to your own trade", frame: "both", render: () => <Markets.MarketsOwnTradeThesis /> },
    { id: "markets-older-theses", title: "Theses written on a launch before the box", frame: "both", render: () => <Markets.MarketsOlderTheses /> },
    { id: "markets-creator-rewards", title: "Creator rewards, graduated", frame: "desktop", render: () => <Markets.MarketsCreatorRewards graduated /> },
    { id: "markets-creator-rewards-bonding", title: "Creator rewards, bonding", frame: "desktop", render: () => <Markets.MarketsCreatorRewards graduated={false} /> },
  ]),
  ...screen("CoinActivityTabs", "CoinActivityTabs.dev.tsx", [
    { id: "coin-activity-trades", title: "Coin activity, trades", frame: "desktop", height: 600, render: () => <div className={styles.activity}><CoinActivityTabs tab="trades" /></div> },
    { id: "coin-activity-page", title: "Coin activity under a chart, beside the trade box", frame: "both", height: 900, render: () => <CoinActivityOnPage /> },
    { id: "coin-activity-trades-price", title: "Coin activity, trades of a coin with no known supply", frame: "both", height: 600, render: () => <div className={styles.activity}><CoinActivityTabs tab="trades" worth="Price" /></div> },
    { id: "coin-activity-holders", title: "Coin activity, holders", frame: "desktop", height: 600, render: () => <div className={styles.activity}><CoinActivityTabs tab="holders" /></div> },
    { id: "coin-activity-top", title: "Coin activity, top traders", frame: "desktop", height: 600, render: () => <div className={styles.activity}><CoinActivityTabs tab="top" /></div> },
    { id: "coin-activity-posts", title: "Coin activity, posts", frame: "desktop", height: 600, render: () => <div className={styles.activity}><CoinActivityTabs tab="posts" /></div> },
  ]),
  ...screen("HolderServices", "HolderServices.dev.tsx", [
    { id: "holder-services-coin", title: "Coin facts, Checks and Holders: service wallets tagged, Top 10 leaves them out", frame: "both", height: 900, render: () => <CoinHolderServices excluded services /> },
    { id: "holder-services-coin-tags-only", title: "Coin facts, Checks and Holders: service wallets tagged, Top 10 still counts them", frame: "both", height: 900, render: () => <CoinHolderServices excluded={false} services /> },
    { id: "holder-services-coin-none", title: "Coin facts, Checks and Holders: no service data (today)", frame: "both", height: 900, render: () => <CoinHolderServices excluded={false} services={false} /> },
    { id: "holder-services-sale", title: "Sale holders: service wallets tagged", frame: "both", height: 900, render: () => <SaleHolderServices services /> },
    { id: "holder-services-sale-table", title: "Sale holders table: service wallets tagged", frame: "both", height: 900, render: () => <SaleHolderTableServices services /> },
    { id: "holder-services-sale-none", title: "Sale holders: no service data (today)", frame: "both", height: 900, render: () => <SaleHolderServices services={false} /> },
  ]),
  ...screen("CoinRisk", "CoinRisk.dev.tsx", [
    { id: "coin-risk-dead", title: "Risk: one holder and no trades for a day", frame: "both", height: 900, render: () => <CoinRiskWarning of="dead" /> },
    { id: "coin-risk-fresh", title: "Risk: a new coin with four holders", frame: "both", height: 900, render: () => <CoinRiskWarning of="fresh" /> },
    { id: "coin-risk-launch", title: "Risk: launched on the defaults, nobody holds it yet", frame: "both", height: 900, render: () => <CoinRiskWarning of="launch" /> },
    { id: "coin-risk-handed", title: "Risk: the launcher passed the creator fees to another wallet", frame: "both", height: 900, render: () => <CoinRiskWarning of="handed" /> },
    { id: "coin-risk-drop", title: "Risk: a new coin whose pool opens well under the curve", frame: "both", height: 900, render: () => <CoinRiskWarning of="drop" /> },
    { id: "coin-risk-thin", title: "Risk: a graduated coin with a thin pool and a quiet day", frame: "both", height: 900, render: () => <CoinRiskWarning of="thin" /> },
  ]),
  ...screen("Chart", "Chart.dev.tsx", [
    { id: "chart-opening-history", title: "Chart opening history", frame: "phone", render: () => <Chart.OpeningHistory /> },
    { id: "chart-quiet-history", title: "Chart with sparse trades", frame: "phone", render: () => <Chart.QuietHistory /> },
    { id: "chart-launch-spike", title: "Chart after a launch spike", frame: "phone", render: () => <Chart.LaunchSpike /> },
    { id: "chart-coin-controls", title: "Chart toolbar while loading", frame: "phone", render: () => <Chart.CoinControls /> },
  ]),
  ...screen("Launch", "Launch.dev.tsx", [
    { id: "launch-identity-empty", title: "Launch, empty", frame: "desktop", height: 900, render: () => <Launch.Empty /> },
    { id: "launch-identity-missing-fields", title: "Launch, missing fields", frame: "desktop", height: 900, render: () => <Launch.MissingFields /> },
    { id: "launch-identity-uploading", title: "Launch, logo uploading", frame: "desktop", height: 900, render: () => <Launch.Uploading /> },
    { id: "launch-identity-uploaded", title: "Launch, logo uploaded", frame: "desktop", height: 900, render: () => <Launch.Uploaded /> },
    { id: "launch-identity-upload-failed", title: "Launch, logo upload failed", frame: "desktop", height: 900, render: () => <Launch.UploadFailed /> },
    { id: "launch-pool-suggestion", title: "Launch, pool-priced pair suggestion", frame: "desktop", height: 900, render: () => <Launch.PoolSuggestion /> },
    { id: "launch-pool-minimum", title: "Launch, pool pair at its minimum", frame: "desktop", height: 900, render: () => <Launch.PoolMinimum /> },
    { id: "launch-oracle-suggestion", title: "Launch, oracle-priced pair suggestion", frame: "desktop", height: 900, render: () => <Launch.OracleSuggestion /> },
    { id: "launch-stable-suggestion", title: "Launch, stablecoin pair suggestion", frame: "desktop", height: 900, render: () => <Launch.StableSuggestion /> },
    { id: "launch-pair-grid", title: "Launch, pair picker open", frame: "desktop", height: 900, render: () => <Launch.PairGrid /> },
    { id: "launch-upfront-fee", title: "Launch, upfront fee", frame: "desktop", height: 900, render: () => <Launch.UpfrontFee /> },
    { id: "launch-waiting-for-payment", title: "Launch, waiting for payment", frame: "desktop", height: 900, render: () => <Launch.WaitingForPayment /> },
    { id: "launch-publishing-paid", title: "Launch, publishing after payment", frame: "desktop", height: 900, render: () => <Launch.PublishingPaid /> },
    { id: "launch-refund-pending", title: "Launch, refund pending", frame: "desktop", height: 900, render: () => <Launch.RefundPending /> },
    { id: "launch-fee-refunded", title: "Launch, fee refunded", frame: "desktop", height: 900, render: () => <Launch.FeeRefunded /> },
    { id: "launch-legacy-fee", title: "Launch, legacy fee", frame: "desktop", height: 900, render: () => <Launch.LegacyFee /> },
    { id: "launch-coin-live", title: "Launch, coin live", frame: "desktop", height: 900, render: () => <Launch.CoinLive /> },
    { id: "launch-home-loops", title: "Launch logo playing in three Home rows", frame: "desktop", render: () => <Launch.HomeLoops /> },
  ]),
  ...screen("Presale", "Presale.dev.tsx", [
    { id: "presale-raise-catalog", title: "Presale raise, every quote coin", frame: "desktop", height: 900, render: () => <Presale.Catalog /> },
    { id: "presale-raise-short-list", title: "Presale raise, six quote coins", frame: "desktop", height: 900, render: () => <Presale.ShortList /> },
  ]),
  ...screen("PageError", "PageError.dev.tsx", [
    { id: "page-error", title: "A page that failed in the browser", frame: "both", height: 760, render: () => <PageError /> },
    { id: "page-error-reference", title: "A page that failed on the server", frame: "both", height: 760, render: () => <PageError reference /> },
  ]),
  ...screen("Signals", "Signals.dev.tsx", [
    { id: "signals-busy", title: "Signals, a busy week", frame: "both", height: 900, render: () => <SignalsDemo state="busy" /> },
    { id: "signals-one", title: "Signals, one row", frame: "both", height: 900, render: () => <SignalsDemo state="one" /> },
    { id: "signals-nobody", title: "Signals, following nobody", frame: "both", height: 900, render: () => <SignalsDemo state="nobody" /> },
    { id: "signals-late", title: "Signals, your own money still loading", frame: "both", height: 1200, render: () => <SignalsDemo state="late" /> },
    { id: "signals-kept", title: "Signals, your own money came late", frame: "both", height: 1200, render: () => <SignalsDemo state="kept" /> },
    { id: "signals-partly", title: "Signals, some of your own money did not load", frame: "both", height: 1200, render: () => <SignalsDemo state="partly" /> },
    { id: "signals-failed", title: "Signals, your own money did not load", frame: "both", height: 1200, render: () => <SignalsDemo state="failed" /> },
    { id: "signals-own-only", title: "Signals, only your own", frame: "both", height: 900, render: () => <SignalsDemo state="own-only" /> },
    { id: "signals-person", title: "Signals, one person picked", frame: "both", height: 900, render: () => <SignalsDemo state="person" /> },
    { id: "signals-buys", title: "Signals, all buys", frame: "both", height: 900, render: () => <SignalsDemo state="buys" /> },
    { id: "signals-you", title: "Signals, all of yours", frame: "both", height: 900, render: () => <SignalsDemo state="you" /> },
    { id: "signals-many", title: "Signals, 500 rows", frame: "both", height: 900, render: () => <SignalsDemo state="many" /> },
    { id: "signals-worst", title: "Signals, long names and large figures", frame: "both", height: 900, render: () => <SignalsDemo state="worst" /> },
    { id: "signals-claiming", title: "Signals, claiming", frame: "both", height: 900, render: () => <SignalsDemo state="claiming" /> },
    { id: "signals-loading", title: "Signals, loading", frame: "both", height: 900, render: () => <SignalsDemo state="loading" /> },
    { id: "signals-visitor", title: "Signals, visitor", frame: "both", height: 900, render: () => <SignalsDemo state="visitor" /> },
    { id: "signals-setup", title: "Signals, no account", frame: "both", height: 900, render: () => <SignalsDemo state="setup" /> },
    { id: "signals-retry", title: "Signals, failed", frame: "both", height: 900, render: () => <SignalsDemo state="retry" /> },
  ]),
];
