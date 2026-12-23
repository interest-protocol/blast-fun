import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import type { SocialPriceHistory } from "@blast/core/modules/social/contracts/prices.ts";
import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { FIXTURE_NOW, fixtureDetail, fixtureViewerEntry } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { fixtureCoinMarket } from "../../../test/fixtures/presale-pages/market-fixtures.ts";

import { SalePriceChart, SalePriceChartView } from "./SalePriceChart";
import { SaleView, TokenomicsCard } from "./SaleView";
import { SideBox } from "./SaleAside";

const sale = fixtureDetail("kstl");
const saleMarketKey = [...queryKeys.home.all, "market", sale.presale.sale_token];
const noPool = fixtureCoinMarket({ price_usd: null, price_as_of_ms: null, fdv_usd: null, market_cap_usd: null });
const history: SocialPriceHistory = {
  presale_id: sale.presale.presale_id,
  coin_type: sale.presale.sale_token,
  tier: "5m",
  from_ms: FIXTURE_NOW - 86_400_000,
  points: [[FIXTURE_NOW - 300_000, "0.002"], [FIXTURE_NOW, "0.0021"]],
  price_usd: "0.0021",
  price_24h_usd: "0.002",
  change_24h_bps: 500,
  day_open_usd: null,
  day_open_ms: null,
};
const chart = (data: SocialPriceHistory | null | undefined, loading = false) => renderToStaticMarkup(
  <SalePriceChartView history={data} loading={loading} onWindow={() => {}} trade={<ButtonBase>Trade KSTL</ButtonBase>} window="24h" />,
);

test("quote history draws without supplying a current price", () => {
  const quote = { coin_type: "test::sui::TSUI", symbol: "TSUI", price: "0.000088098231292", as_of_ms: FIXTURE_NOW, points: history.points, change_24h_bps: null };
  const data = { ...history, price_usd: null, points: [], quote };
  const html = chart(data);
  assert.match(html, /<span>Price<\/span><strong>—<\/strong>/);
  assert.match(html, /data-price-history="available"/);
  assert.doesNotMatch(html, /USD price unavailable/);
  assert.doesNotMatch(html, /Last observation|Last checked/);
  assert.doesNotMatch(html, /\$|\+5\.00%/);
  const opening = chart({ ...data, quote: { ...quote, points: [quote.points[0]!] } });
  assert.doesNotMatch(opening, /data-price-history="available"/);
  assert.match(opening, /More trades fill the chart/);
  assert.doesNotMatch(chart({ ...data, price_usd: "0.0021" }), /data-price-history="available"/, "the USD series takes priority");
});

test("old quote observations stay in the historical range", () => {
  const oldPoints = [[FIXTURE_NOW - 172_800_000, "0.000088"], [FIXTURE_NOW - 129_600_000, "0.000088"]] as const;
  const quote = { coin_type: "test::sui::TSUI", symbol: "TSUI", price: "0.000088", as_of_ms: oldPoints[1][0], points: oldPoints, change_24h_bps: null };
  const oldHistory = { ...history, price_usd: null, price_24h_usd: null, change_24h_bps: null, points: [], quote };
  const recent = chart({ ...oldHistory, quote: { ...quote, points: [] } });
  assert.match(recent, /Quiet in this period/);
  assert.doesNotMatch(recent, /today/, "an unmeasured change is left out with its label");
  assert.doesNotMatch(recent, /0\.00%|data-price-history="available"/);
  const all = renderToStaticMarkup(<SalePriceChartView history={oldHistory} loading={false} onWindow={() => {}} trade={null} window="launch" />);
  assert.match(all, /data-price-history="available"/);
  assert.match(all, /<span>Price<\/span><strong>—<\/strong>/);
  assert.doesNotMatch(all, /USD price unavailable/);
  assert.doesNotMatch(all, /0\.00%|\$|converted to USD/);
  const opening = chart({ ...oldHistory, quote: { ...quote, points: [oldPoints[0]] } });
  assert.match(opening, /More trades fill the chart/);
  assert.doesNotMatch(opening, /today/);
  assert.doesNotMatch(opening, /0\.00%|data-price-history="available"/);
});

test("a SUI-quoted sale keeps its USD history while current price is unconfirmed", () => {
  const suiSale = fixtureDetail("drft").presale;
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.prices.history(`presale:${suiSale.presale_id}`, "launch"), { ...history, coin_type: suiSale.sale_token, presale_id: suiSale.presale_id });
  const html = renderToStaticMarkup(withQueryClient(client, <SalePriceChart sale={suiSale} trade={<ButtonBase>Trade DRFT</ButtonBase>} />));
  assert.match(html, /data-price-history="available"/);
  assert.match(html, /<span>Price<\/span><strong>—<\/strong>/);
  assert.doesNotMatch(html, /today|\$0\.0021/);
  assert.doesNotMatch(html, /USD price unavailable|Not enough history/);
  client.clear();
});

test("the chart draws indexed history when at least two points are available", () => {
  const real = chart(history);
  assert.match(real, /data-price-history="available"/);
  for (const data of [undefined, null, { ...history, points: [] }, { ...history, points: [history.points[0]!] }]) {
    const html = chart(data);
    assert.doesNotMatch(html, /data-price-history="available"/);
    // The empty state has a decorative chart icon, never a plot of invented trades.
    assert.doesNotMatch(html, /recharts|<svg(?![^>]*aria-hidden="true")|<canvas/);
    assert.equal(html.match(/<svg/g)?.length, 1);
    assert.match(html, /Trade KSTL/);
  }
  assert.match(chart(undefined, true), /Loading price history/);
  assert.match(chart(null), /Chart starts with the next trade/);
  assert.doesNotMatch(chart({ ...history, price_usd: null, change_24h_bps: null }), /today|>-</);
});

test("the shared chart leads, history is open, and participants get an allocation tab", () => {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale.presale_id}`, "launch"), history);
  const html = renderToStaticMarkup(withQueryClient(client, <SaleView
    detail={sale}
    nowMs={FIXTURE_NOW}
    watch={{ on: false, toggle: () => undefined }}
    position={<div role="alert">Your position could not load.</div>}
    tradingClaims={<ButtonBase>Claim 440,000,000 KSTL</ButtonBase>}
    viewerEntry={fixtureViewerEntry("kstl")}
  />));
  assert.match(html, /role="alert">Your position could not load/);
  const doc = JSDOM.fragment(html);
  assert.ok(doc.querySelector("[data-coin-chart-header] [data-coin-identity]"));
  assert.equal(doc.querySelectorAll("[data-blast-star]").length, 0, "a listed presale uses the same star-free coin header");
  assert.ok(html.indexOf("data-coin-chart-header") < html.indexOf("Your position could not load."));
  assert.ok(html.indexOf("Your position could not load.") < html.indexOf("Claim 440,000,000"));
  // Supply leads, as on a curve coin: the supply, then its split as a ring; the sale's record is the next tab.
  assert.match(doc.querySelector("#coin-details [role=tabpanel]:not([hidden])")?.textContent ?? "", /Total supply1B KSTL.*Initial allocation100%Presale buyers45%/);
  assert.match(doc.querySelector('#coin-details [role=tabpanel][data-kind="history"]')?.textContent ?? "", /Backers.*Since launch.*Where the money goes.*Raise/);
  // Since launch compares market caps, never per-token prices.
  const since = doc.querySelector('section[aria-label="Since launch"]')?.textContent ?? "";
  assert.match(since, /Backers’ entry MCap\$[0-9.]+[KMB]?.*MCap now\$[0-9.]+[KMB]?/);
  assert.doesNotMatch(since, /Presale price|Price now/);
  assert.match(doc.querySelector("#coin-details [role=tablist]")?.textContent ?? "", /Your KSTL/);
  assert.equal(doc.querySelectorAll('#coin-details dl[aria-label="Initial allocation"]').length, 1);
  assert.equal(doc.querySelectorAll('#coin-details dl[aria-label="Where the money goes"]').length, 1);
  assert.doesNotMatch(html, /presaleHistory|Add to watchlist|LP locked|Locked forever|Latest activity|My commits|Big commits|Show on chart/);
  assert.ok(doc.querySelector("#coin-trade"));
  const open = renderToStaticMarkup(<SaleView detail={fixtureDetail("mrdn")} nowMs={FIXTURE_NOW} viewerEntry={null} />);
  assert.doesNotMatch(open, /data-sale-market|id="presaleHistory"/);
  assert.match(open, /Raise/);
  client.clear();
});

test("what the sale still owes sits under the ticket once, and moves to its tab when settled", () => {
  const client = createTestQueryClient();
  const entry = fixtureViewerEntry("kstl");
  const vesting = { schedule_id: `0x${"cd".repeat(32)}`, beneficiary: `0x${"ab".repeat(32)}`, total: "10", claimed: "4", remaining: "6" };
  function places(mine: Partial<NonNullable<typeof entry.mine>>) {
    const doc = JSDOM.fragment(renderToStaticMarkup(withQueryClient(client, <SaleView
      detail={sale} nowMs={FIXTURE_NOW} viewerEntry={{ ...entry, mine: { ...entry.mine!, ...mine } }} tradingClaims={<i data-claims="" />}
    />)));
    return ["#coin-trade", "#coin-details"].map((place) => doc.querySelectorAll(`${place} [data-claims]`).length);
  }
  assert.deepEqual(places({ claimed: false, claimable_tokens: "10000" }), [1, 0]);
  assert.deepEqual(places({ claimed: true, buyer_vesting: vesting }), [1, 0], "tokens left in the schedule");
  assert.deepEqual(places({ claimed: false, claim_wallet_participated: false }), [1, 0], "another linked wallet must claim");
  assert.deepEqual(places({ claimed: false, claim_wallet_claimed: true, claimable_tokens: "0" }), [1, 0], "this wallet has claimed, another has not");
  assert.deepEqual(places({ claimed: true, buyer_vesting: { ...vesting, claimed: "10", remaining: "0" } }), [0, 1]);
  assert.deepEqual(places({ claimed: true }), [0, 1]);
  client.clear();
});

test("overflow-only buyers see the refund before any refund payment is recorded", () => {
  const client = createTestQueryClient();
  const entry = fixtureViewerEntry("kstl");
  const detail = { ...sale, presale: { ...sale.presale, raised_atoms: "101", target_atoms: "100" } };
  const mine = { ...entry.mine!, claimed: false, claimable_tokens: "0", refund_atoms: "0" };
  function ticketColumn(claimed: boolean) {
    const viewerEntry = { ...entry, mine: { ...mine, claimed, claim_wallet_claimed: claimed } };
    const doc = JSDOM.fragment(renderToStaticMarkup(withQueryClient(client, <SaleView
      detail={detail} nowMs={FIXTURE_NOW} viewerEntry={viewerEntry} tradingClaims={<ButtonBase>Claim refund</ButtonBase>}
    />)));
    return doc.querySelector("#coin-trade")?.textContent ?? "";
  }
  assert.match(ticketColumn(false), /Claim refund/);
  assert.doesNotMatch(ticketColumn(true), /Claim refund/);
  client.clear();
});

test("a migrated coin with no price or vesting keeps Trade available without invented market figures", () => {
  const client = createTestQueryClient();
  client.setQueryData(saleMarketKey, noPool);
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale.presale_id}`, "launch"), null);
  const detail = { ...sale, vesting: null, team_vesting: null, presale: { ...sale.presale, price_usd: null, presale_price_usd: null, multiple: null } };
  const html = renderToStaticMarkup(withQueryClient(client, <SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(html, /id="coin-trade"/);
  assert.doesNotMatch(html, /Your KSTL/);
  assert.match(html, /Chart starts with the next trade/);
  assert.doesNotMatch(html, /<h2>Team vesting<\/h2>|Vesting window|Since launch<\/h3>/);
  client.clear();
});

test("aggregate vesting dates do not imply a shared recipient schedule", () => {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale.presale_id}`, "launch"), null);
  client.setQueryData(["blast", "vesting", "search", sale.presale.sale_token], { pages: [{ schedules: [], next: null }], pageParams: [""] });
  const html = renderToStaticMarkup(withQueryClient(client, <SaleView detail={{ ...sale, team_vesting: null }} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(html, /Vesting window/);
  assert.match(html, /Recipients may have different vesting schedules/);
  assert.match(html, /Earliest unlock/);
  assert.match(html, /Latest vesting end/);
  client.clear();
});

test("the coin page shows a dash while the pool and current price are unconfirmed", () => {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale.presale_id}`, "launch"), null);
  const html = renderToStaticMarkup(withQueryClient(client, <SaleView detail={sale} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  const market = html.slice(html.indexOf("data-coin-chart-header"), html.indexOf('id="coin-details"'));
  assert.equal(JSDOM.fragment(market).querySelector("[data-no-price] strong")?.textContent, "—");
  assert.doesNotMatch(market, /\$0\.0021/);
  assert.match(market, /data-compact-chart/);
  assert.match(market, /aria-label="Loading price history"/);
  assert.doesNotMatch(market, /data-price-history="available"/);
  client.clear();
});

test("missing market prices remain empty and settled allocations are clearly claimed", () => {
  const detail = { ...sale, presale: { ...sale.presale, price_usd: null, multiple: null } };
  const visitor = renderToStaticMarkup(<SideBox detail={detail} entry={null} now={FIXTURE_NOW} />);
  assert.equal(visitor, "", "a visitor has no duplicate price or trade availability card");
  assert.doesNotMatch(visitor, /skeleton|price is updating/);
  const entry = fixtureViewerEntry("kstl");
  const settled = { ...entry, mine: { ...entry.mine!, claimed: true, claimable_tokens: "0", claimed_tokens: "440000000000000000" } };
  const html = renderToStaticMarkup(<SocialViewerProvider signedIn><SideBox detail={detail} entry={settled} now={FIXTURE_NOW} /></SocialViewerProvider>);
  assert.match(html, /Presale tokens claimed/);
  assert.doesNotMatch(html, /since the presale/);
  const document = new JSDOM(html).window.document;
  assert.equal(document.querySelector(".coin-amount")?.textContent, "440M KSTL");
  assert.doesNotMatch(html, /data-claim="claim_tokens"/);
});

test("the coin's identity carries its essential facts and actions; the supply is the column's Tokenomics", () => {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale.presale_id}`, "launch"), history);
  const detail = { ...sale, presale: { ...sale.presale, metadata: { ...sale.presale.metadata!, tagline: "A token description", cover: { url: "https://blob.example/nogas-cover.webp", width: 1536, height: 512 } } } };
  const html = renderToStaticMarkup(withQueryClient(client, <SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} watch={{ on: false, toggle: () => undefined }} />));
  const profile = html.slice(html.indexOf("data-coin-identity"), html.indexOf('id="coin-details"'));
  assert.doesNotMatch(profile, /<details/);
  for (const label of ["Kestrel", "$KSTL", "Graduated", "Team verified by Blast", "Dev", "Follow"]) assert.ok(profile.includes(label), label);
  assert.doesNotMatch(profile, /Add to watchlist|Presale links/);
  assert.match(profile, /aria-label="Coin [^"]+\. Copy full coin address"/);
  assert.equal(JSDOM.fragment(profile).textContent?.includes(detail.presale.sale_token), false);
  assert.doesNotMatch(profile, /Share on X/);
  const document = new JSDOM(html).window.document;
  const cover = document.querySelector("[data-coin-cover] > img");
  assert.equal(cover?.getAttribute("src"), "https://blob.example/nogas-cover.webp");
  assert.match(cover?.closest("section")?.textContent ?? "", /About.*A token description/);
  assert.ok(!document.querySelector("[data-coin-identity] [data-coin-cover]"));
  assert.ok(html.indexOf("data-coin-chart-header") < html.indexOf("A token description"));
  assert.ok(html.indexOf('id="coin-details"') < html.indexOf('A token description'));
  const tokenomics = renderToStaticMarkup(<TokenomicsCard sale={sale.presale} terms={sale.terms!} />);
  assert.match(tokenomics.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), /Tokenomics 1B KSTL, fixed supply Presale buyers 45% 450M KSTL/);
  client.clear();
});

test("a price response for another token cannot label this token's chart", () => {
  const client = createTestQueryClient();
  client.setQueryData(saleMarketKey, noPool);
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale.presale_id}`, "launch"), { ...history, coin_type: "other::coin::OTHER", price_usd: "999" });
  const html = renderToStaticMarkup(withQueryClient(client, <SaleView detail={sale} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.doesNotMatch(html, /\$999/);
  assert.doesNotMatch(html, /Observation time unavailable/);
  client.clear();
});

test("quote history takes precedence over an untimestamped USD summary", () => {
  const client = createTestQueryClient();
  client.setQueryData(saleMarketKey, noPool);
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale.presale_id}`, "launch"), {
    ...history, price_usd: null, points: [],
    quote: { coin_type: "test::sui::TSUI", symbol: "TSUI", price: "0.000088098231292", as_of_ms: FIXTURE_NOW, points: history.points, change_24h_bps: null },
  });
  const html = renderToStaticMarkup(withQueryClient(client, <SaleView detail={sale} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(html, /data-price-history="available"/);
  assert.equal(JSDOM.fragment(html).querySelector("[data-no-price] strong")?.textContent, "—");
  assert.doesNotMatch(html, /Last observation|Last checked/);
  client.clear();
});

test("chart timestamps and explanatory captions are omitted while empty and failed states remain", () => {
  const render = (data: SocialPriceHistory | null, failed = false) => renderToStaticMarkup(
    <SalePriceChartView failed={failed} history={data} loading={false} onWindow={() => {}} trade={null} window="24h" />,
  );
  for (const data of [history, { ...history, points: [] }, null]) {
    assert.doesNotMatch(render(data), /Last observation|Last checked|Observation time unavailable|Indexed pool prices|executable quotes|Refreshes every/);
  }
  assert.match(render(null), /Chart starts with the next trade/);
  assert.match(render(history, true), /Price history could not load/);
});
