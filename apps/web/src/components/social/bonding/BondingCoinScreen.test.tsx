import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { BondingCoinScreen } from "./BondingCoinScreen.tsx";
import { originLabel } from "./coin-back-place.ts";
import { CoinExecution } from "#web/components/launchpad/coin/CoinExecution.tsx";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinScreenFixture } from "../../../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { coinsByIdsQuery } from "#web/components/social/coin-home/home-client.ts";
import { marketVolume } from "#web/components/social/coin-home/home-model.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { priceQuery } from "#web/components/social/prices/price-client.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { parseCoinPageKey } from "@blast/core/modules/launchpad-coin/page-key.ts";

function coinScreen(page: CoinPage, verified = false, charted = true, postQuantum?: string) {
  return <BondingCoinScreen page={page} verified={verified} details={{ tagline: "A permanent coin", iconUrl: "https://example.com/launch.webp", cover: null, links: [], postQuantum }} slots={{
    chart: charted ? <p>Chart fixture</p> : null, execution: <CoinExecution page={page} />,
    activity: <p>Recent trades fixture</p>, holders: <p>Top holders fixture</p>,
    theses: <p>Theses fixture</p>, market: null, overview: null, discovery: null,
  }} />;
}

function render(page: CoinPage, verified = false) {
  return new JSDOM(renderToStaticMarkup(coinScreen(page, verified))).window.document;
}

test("graduated page leads with venue economics instead of the emptied curve", () => {
  const page = coinScreenFixture();
  const doc = render(page);
  const overview = doc.querySelector('[aria-label="Market overview"]')!;
  // While the dollar rate is read, a coin with a supply leads with its market cap as a dash; the price waits under it.
  assert.match(doc.body.textContent!, /Market cap—.*Price —.*FDV.*\$53\.9K.*Holders.*Volume 24h.*Supply.*Chart fixture/);
  assert.match(overview.textContent!, /FDV.*Holders.*Volume 24h.*Supply1B/);
  assert.ok(page.coin.state === "available");
  const tag = doc.querySelector("[data-coin-chart-header] [data-coin-type-tag]");
  assert.equal(tag?.querySelector("code")?.textContent, "0x3f1e…8b2c");
  assert.match(tag?.parentElement?.textContent ?? "", /Address.*Created by.*Created.*Explorer.*Link.*Description/);
  assert.ok(tag?.querySelector('button[aria-label$="Copy full coin address"]'));
  const header = doc.querySelector("[data-coin-chart-header]")!;
  assert.ok(header.querySelector('button[aria-label="Copy short coin link"]'));
  assert.match(header.querySelector('a[target="_blank"]')!.getAttribute("href")!, /^https:\/\/suiscan\.xyz\/mainnet\/coin\//);
  assert.ok(header.querySelector("time[datetime]"));
  assert.ok(header.querySelector('button[aria-label="Read token description"]'));
  assert.equal(doc.querySelector("progress"), null);
  assert.doesNotMatch(doc.body.textContent!, /to graduate|Locked forever|Graduates to|Starting liquidity/);
  assert.match(doc.body.textContent!, /Graduated/);
  assert.equal(doc.querySelector('[aria-label="Launch progress"]'), null);
  assert.equal(doc.querySelector('[aria-label="Launch history"] button')?.getAttribute("aria-expanded"), "false");
});

test("Copy short coin link writes the base58 launch link, which opens the same launch", async (t) => {
  const { document, window } = installTestDom();
  const { createRoot } = await import("react-dom/client");
  const page = coinScreenFixture();
  const copies: string[] = [];
  Object.defineProperty(window.navigator, "clipboard", { value: { writeText: async (text: string) => { copies.push(text); } }, configurable: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(coinScreen(page)));
  const button = container.querySelector<HTMLButtonElement>('[data-coin-chart-header] button[aria-label="Copy short coin link"]');
  assert.ok(button);
  await act(async () => button.click());
  assert.equal(copies.length, 1);
  const link = copies[0]!;
  assert.ok(link.length <= 100, link);
  assert.deepEqual(parseCoinPageKey(new URL(link).pathname.slice("/coin/".length)), { kind: "launch-id", launchId: page.launchId });
  assert.equal(button.getAttribute("aria-label"), "Copied");
});

test("the post-quantum badge opens the coin publication transaction and keeps the known-deployer mark", () => {
  const page = coinScreenFixture();
  const digest = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
  const doc = new JSDOM(renderToStaticMarkup(coinScreen(page, true, true, digest))).window.document;
  const selector = 'a[aria-label="Post-quantum publishing. View coin publication transaction"]';
  const publicationLink = doc.querySelector<HTMLAnchorElement>(selector);
  assert.equal(publicationLink?.href, `https://suiscan.xyz/mainnet/tx/${digest}`);
  assert.equal(publicationLink?.target, "_blank");
  assert.ok(publicationLink?.relList.contains("noopener"));
  assert.ok(publicationLink?.matches('[data-ui-icon][data-ui-size="xs"][data-ui-variant="secondary"]'));
  assert.ok(doc.querySelector('svg[aria-label="Known deployer"]'));
  assert.equal(publicationLink?.parentElement?.closest("a, button"), null);
  assert.equal(render(page, true).querySelector(selector), null);
});

// This fails if a graduated coin's page sends the trader back to the bonding board it left.
test("opened directly, a graduated page goes back to Home's Graduated tab and a filling curve to Bonding", () => {
  const back = (page: CoinPage) => render(page).querySelector("a")!;
  const graduated = back(coinScreenFixture("migrated"));
  assert.equal(graduated.textContent, "Graduated");
  assert.equal(graduated.getAttribute("href"), "/?stage=graduated");
  const live = back(coinScreenFixture("live"));
  assert.equal(live.textContent, "Bonding");
  assert.equal(live.getAttribute("href"), "/bonding");
});

test("back from a list names where the viewer came from: Bonding, Home, or the Home tab its link named", () => {
  const label = (path: string) => originLabel(new URL(path, "https://blast.test"));
  assert.deepEqual(["/bonding", "/bonding?sort=progress", "/", "/?stage=almost", "/?stage=graduated", "/?src=following&stage=almost"].map(label),
    ["Bonding", "Bonding", "Home", "Graduating", "Graduated", "Home"]);
});

test("the creator byline uses the wallet’s SuiNS name when available", () => {
  const page = coinScreenFixture();
  const creator = '[data-coin-chart-header] .creator';
  const named = render({ ...page, creatorName: "creator.sui" }).querySelector(creator);
  const unnamed = render(page).querySelector(creator);
  assert.equal(named?.textContent, "Created by creator.sui");
  assert.equal(unnamed?.textContent, "Created by 0x5e9f…0b17");
  assert.ok(page.coin.state === "available");
  assert.ok(named?.querySelector('button[aria-label="Created by creator.sui. Copy creator wallet address"]'));
  assert.ok(!named?.innerHTML.includes(page.coin.data.creator!));
});

test("the byline shows the public launch wallet for unclaimed Blast creator rights", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.coin.state === "available" && page.fresh.status === "read");
  const launcher = page.coin.data.creator!;
  const unclaimed = {
    ...page,
    coin: { ...page.coin, data: { ...page.coin.data, creator: null, creatorSource: null, launcher } },
    fresh: { ...page.fresh, launch: { ...page.fresh.launch, creatorRecipient: { kind: "account" as const, accountCommitment: new Uint8Array(32).fill(0xab) } } },
  };
  const selector = '[data-coin-chart-header] .creator';
  const byline = render(unclaimed).querySelector(selector);
  assert.equal(byline?.textContent, "Created by 0x5e9f…0b17");
  assert.ok(byline?.querySelector('button[aria-label="Created by 0x5e9f…0b17. Copy creator wallet address"]'));
  assert.ok(!byline?.innerHTML.includes(launcher));

  const missing = render({ ...unclaimed, coin: { ...unclaimed.coin, data: { ...unclaimed.coin.data, launcher: null } } }).querySelector(selector);
  assert.equal(missing?.textContent, "Created by a Blast account");
  assert.equal(missing?.getAttribute("title"), null);
  assert.equal(missing?.querySelector("button"), null);
});

test("the byline uses the on-chain wallet while the indexed creator is missing", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.coin.state === "available" && page.fresh.status === "read");
  const address = page.coin.data.creator!;
  const doc = render({
    ...page,
    coin: { ...page.coin, data: { ...page.coin.data, creator: null, creatorSource: null, launcher: `0x${"a".repeat(64)}` } },
    fresh: { ...page.fresh, launch: { ...page.fresh.launch, creatorRecipient: { kind: "address", address } } },
  });
  const creator = doc.querySelector('[data-coin-chart-header] .creator');
  assert.equal(creator?.textContent, "Created by 0x5e9f…0b17");
  assert.ok(!creator?.innerHTML.includes(address));
});

test("clicking the creator byline copies the full wallet behind a SuiNS name", async (t) => {
  const { document, window } = installTestDom();
  const { createRoot } = await import("react-dom/client");
  const page = coinScreenFixture();
  assert.ok(page.coin.state === "available" && page.coin.data.creator);
  const copies: string[] = [];
  const writeText = async (address: string) => { copies.push(address); };
  Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(coinScreen({ ...page, creatorName: "creator.sui" })));
  const button = container.querySelector<HTMLButtonElement>('button[aria-label$="Copy creator wallet address"]');
  assert.ok(button);
  assert.ok(button.querySelector("svg"));
  const byline = [...button.querySelectorAll("span")].find((span) => span.textContent === "Created by creator.sui");
  assert.ok(byline);
  await act(async () => byline.click());
  assert.deepEqual(copies, [page.coin.data.creator]);
  assert.equal(button.getAttribute("aria-label"), "Copied");
});

test("fresh graduation wins over a lagging curve lifecycle and source", () => {
  const graduated = coinScreenFixture();
  const lagging = coinScreenFixture("live");
  const doc = render({ ...graduated, curve: lagging.curve, source: lagging.source, conflict: { indexed: "live", fresh: "migrated" } });
  assert.ok(doc.querySelector('[aria-label="Market overview"]'));
  assert.equal(doc.querySelector("progress"), null);
  assert.match(doc.body.textContent!, /Graduated.*Live data is catching up/);
});

test("graduated reading order groups market stats above the chart and recent trades", () => {
  const text = render(coinScreenFixture()).body.textContent!;
  assert.ok(text.indexOf("FDV") < text.indexOf("Chart fixture"));
  assert.ok(text.indexOf("FDV") < text.indexOf("Recent trades fixture"));
  assert.ok(text.indexOf("Recent trades fixture") < text.indexOf("Top holders fixture"));
  assert.ok(text.indexOf("Top holders fixture") < text.indexOf("A permanent coin"));
  assert.ok(text.indexOf("Recent trades fixture") < text.indexOf("Tokenomics"));
  assert.equal(text.split("Recent trades fixture").length - 1, 1);
  assert.equal(text.split("Top holders fixture").length - 1, 1);
  assert.match(text, /Pool fees.*Pool trading fee/);
  assert.doesNotMatch(text, /Curve fees|Trade fee · Quote/);
});

test("coin fee splits show only funded shares, with exact percentages", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.coin.state === "available" && page.curve.state === "available");
  const observation = { cursor: "100:1:2:0", timestamp_ms: 1000 };
  const doc = render({
    ...page,
    coin: { ...page.coin, data: { ...page.coin.data, feePolicy: {
      curve: { ...observation, protocol_bps: "0" },
      lp: { ...observation, policy_id: `0x${"a".repeat(64)}`, source: "default", meme_bps: "0", quote_bps: "1",
        override_cursor: null, override_timestamp_ms: null },
    } } },
    curve: { ...page.curve, data: { ...page.curve.data, split: { routes: [
      { destination: { kind: "Owner" }, bps: 9900n },
      { destination: { kind: "HolderRewards" }, bps: 0n },
      { destination: { kind: "Burn" }, bps: 100n },
    ] } } },
  });
  const title = [...doc.querySelectorAll("h2")].find((heading) => heading.textContent === "Where money goes");
  assert.ok(title);
  const fees = title.parentElement!;
  const value = (label: string) => fees.querySelector(`[data-market-fact="${label}"] dd`)?.textContent;
  assert.equal(value("Curve fees"), "Creator 100%");
  assert.equal(value("Blast’s share of pool fees (SUI)"), "0.01%");
  assert.equal(value("Blast’s share of pool fees (FROGGY)"), undefined);
  assert.equal(value("Creator"), "99%");
  assert.equal(value("Holder rewards"), undefined);
  assert.equal(value("Buyback & burn"), "1%");
});

test("venue facts remain visible when curve history cannot be read", () => {
  const page = coinScreenFixture();
  const doc = render({ ...page, curve: { state: "unavailable", reason: "down" } });
  assert.match(doc.body.textContent!, /Market cap—.*Price —.*Volume 24h.*Chart fixture/);
  assert.match(doc.body.textContent!, /Graduated/);
  assert.equal(doc.querySelector('[aria-label="Launch history"]'), null);
});

test("venue economics retain their own units when both coin and curve reads fail", () => {
  const page = coinScreenFixture();
  const doc = render({ ...page, curve: { state: "unavailable", reason: "down" }, coin: { state: "unavailable", reason: "down" } });
  assert.match(doc.body.textContent!, /Market cap—.*Price —.*FDV.*\$53\.9K.*Volume 24h.*Chart fixture/);
});

test("venue outage retains graduation and recovery without curve-price fallback or active trade controls", () => {
  const page = coinScreenFixture();
  const doc = render({ ...page, venue: { state: "unavailable", reason: "down" }, availability: { kind: "venue-unavailable", route: page.fresh.status === "read" ? page.fresh.route : assert.fail(), reason: "unreachable" } });
  const overview = doc.querySelector('[aria-label="Market overview"]')!;
  assert.match(doc.body.textContent!, /Market data is catching upReload/);
  assert.doesNotMatch(doc.body.textContent!, /Complete migration|closed at migration|Couldn’t load pool market data/);
  assert.doesNotMatch(overview.textContent!, /FDV|Volume 24h|pool price/);
  assert.match(doc.body.textContent!, /Graduated/);
  assert.equal(doc.querySelectorAll('[aria-label="Trade"] button:not([disabled])').length, 0);
});

test("a full market outage shows one recovery state and keeps the published launch logo", () => {
  const page = coinScreenFixture();
  const route = page.fresh.status === "read" ? page.fresh.route : assert.fail();
  const down = { state: "unavailable", reason: "unreachable" } as const;
  const doc = render({ ...page, curve: down, coin: down, venue: { state: "unavailable", reason: "no venue pool recorded" }, availability: { kind: "venue-unavailable", route, reason: "no venue pool recorded" } });
  assert.equal(doc.body.textContent!.split("Market data is catching up").length - 1, 1);
  assert.doesNotMatch(doc.body.textContent!, /Complete migration|Chart fixture|Recent trades fixture/);
  assert.ok(doc.querySelector('img[src="https://example.com/launch.webp"]'));
});

test("last-good data during a market outage keeps launch facts and only one delay notice", () => {
  const page = coinScreenFixture();
  const cached = coinScreenFixture("migration_ready");
  assert.ok(cached.curve.state === "available" && cached.coin.state === "available");
  const route = page.fresh.status === "read" ? page.fresh.route : assert.fail();
  const reason = "no venue pool recorded";
  const doc = render({
    ...page, curve: { ...cached.curve, state: "stale", reason: "not_ready" },
    coin: { ...cached.coin, state: "stale", reason: "not_ready" },
    conflict: { indexed: "migration_ready", fresh: "migrated" },
    venue: { state: "unavailable", reason },
    availability: { kind: "venue-unavailable", route, reason },
  });
  assert.match(doc.querySelector('[aria-label="Market overview"]')!.textContent!, /Holders/);
  assert.equal(doc.body.textContent!.split("Market data is catching up").length - 1, 1);
  assert.doesNotMatch(doc.body.textContent!, /Market data is delayed|Live data is catching up|Complete migration|Chart fixture|Recent trades fixture/);
});

test("missing optional price/FDV are omitted", () => {
  const page = coinScreenFixture();
  assert.ok(page.venue?.state === "available");
  const pool = page.venue.data;
  const doc = render({ ...page, venue: { ...page.venue, data: { ...pool, fdvUsd: null, economics: { ...pool.economics, price: null, marketCap: null } } } });
  assert.doesNotMatch(doc.body.textContent!, /pool price[^a-z]*[\d.].*SUI|FDV/);
});

test("missing USD conversion omits FDV without relabeling quote amounts as dollars", () => {
  const page = coinScreenFixture();
  assert.ok(page.venue?.state === "available");
  assert.ok(page.curve.state === "available");
  // The dollar rate's read has answered with no price: the wait is over, so the pool price leads in the quote coin.
  const client = createTestQueryClient();
  client.setQueryData(priceQuery({ kind: "coin", id: quotePriceType(page.curve.data.launch.quoteType), window: "1h" }).queryKey, { price_usd: null, price_as_of_ms: Date.now() } as never);
  const doc = new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen({ ...page, venue: { ...page.venue, data: { ...page.venue.data, fdvUsd: null } } })))).window.document;
  client.clear();
  const overview = doc.querySelector('[aria-label="Market overview"]')!;
  assert.doesNotMatch(overview.textContent!, /FDV/);
  assert.match(doc.body.textContent!, /Current pool price.*SUI.*Volume 24h.*Chart fixture/);
  assert.doesNotMatch(doc.body.textContent!, /Market cap/);
});

test("stale venue data is marked delayed without losing the graduated view", () => {
  const page = coinScreenFixture();
  assert.ok(page.venue?.state === "available");
  const doc = render({ ...page, venue: { ...page.venue, state: "stale", reason: "lagging" } });
  assert.match(doc.body.textContent!, /Market data is delayed/);
  assert.ok(doc.querySelector('[aria-label="Market overview"]'));
});

test("test quote amounts use the same TSUI display alias after graduation", () => {
  const page = coinScreenFixture();
  assert.ok(page.curve.state === "available");
  const curve = page.curve.data;
  const doc = render({ ...page, curve: { ...page.curve, data: { ...curve, launch: { ...curve.launch, quoteType: CREATE_TEST_SUI_QUOTE_TYPE } } } });
  const overview = doc.querySelector('[aria-label="Market overview"]')!;
  assert.match(doc.body.textContent!, /Market cap—.*Price.*TSUI.*Volume 24h.*Chart fixture/);
  assert.match(overview.textContent!, /FDV\$53\.9K/);
});

test("bonding keeps progress while migration-ready shows target reached and keeps curve trading closed", () => {
  const bonding = render(coinScreenFixture("live"));
  assert.ok(bonding.querySelector("progress"));
  assert.match(bonding.body.textContent!, /to graduate/);
  const pending = render(coinScreenFixture("migration_ready"));
  assert.match(pending.body.textContent!, /Graduation target reachedMigration pending/);
  assert.equal(pending.querySelector("progress"), null);
  assert.equal(pending.querySelectorAll('[aria-label="Trade"] button:not([disabled])').length, 0);
});

// This fails if a graduated page's read shows its current pool's own tape instead of Home's 24h volume for the coin.
test("a graduated page's 24h volume is Home's figure for the coin, and an unpriced sum shows no figure", () => {
  const page = coinScreenFixture("migrated");
  assert.ok(page.curve.state === "available");
  const coinType = page.curve.data.launch.coinType;
  const client = createTestQueryClient();
  const coin: HomeCoin = { ...fixtureMarket(), presale_id: null, coin_type: coinType, dex_volume: { usd: "52340.5", usd_complete: false, venues: { cetus: { usd: null, usd_complete: false }, bluefin: { usd: "52340.5", usd_complete: true } } } };
  const seed = (each: HomeCoin) => client.setQueryData(
    coinsByIdsQuery([coinType], "24h", undefined, true).queryKey,
    { coins: [each], missing: [], clock_ms: 0, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, pool_volumes: {} },
  );
  const overview = () => new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen(page)))).window.document
    .querySelector('[aria-label="Market overview"]')!.textContent!;
  seed(coin);
  assert.equal(marketVolume(coin).text, "$52.3K+");
  assert.ok(overview().includes(`Volume 24h${marketVolume(coin).text}`), overview());
  seed({ ...coin, dex_volume: { ...coin.dex_volume!, usd: null } });
  assert.doesNotMatch(overview(), /Volume 24h/);
});

// This fails if a live curve's page has no 24h volume on first load while Home shows one, or shows an unknown sum as 0.
// Home sends a filling curve no `dex_volume`, so the figure is its tracked trades (`activity`).
test("a bonding page's 24h volume is Home's figure for the coin on first load, and an unpriced sum shows no figure", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available");
  const coinType = page.curve.data.launch.coinType;
  const client = createTestQueryClient();
  const market = fixtureMarket();
  const trade = { quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "1000000000", usd: "428", usd_complete: true };
  const coin: HomeCoin = { ...market, presale_id: null, coin_type: coinType, activity: { ...market.activity, bought: [trade] } };
  const seed = (each: HomeCoin) => client.setQueryData(
    coinsByIdsQuery([coinType], "24h", undefined, true).queryKey,
    { coins: [each], missing: [], clock_ms: 1000, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 1000, lag_ms: 0 }, pool_volumes: {} },
  );
  const progress = () => new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen(page)))).window.document
    .querySelector('[aria-label="Launch progress"]')!;
  const volume = () => [...progress().querySelectorAll("dt")].find((label) => label.textContent === "Volume 24h")?.parentElement;
  assert.equal(volume()?.dataset.timingState, "pending");
  seed(coin);
  assert.equal(marketVolume(coin).text, "$428");
  assert.equal(volume()?.textContent, "Volume 24h$428");
  assert.equal(volume()?.dataset.timingState, "settled");
  assert.equal(volume()?.dataset.timingAsOf, "1000");
  seed({ ...coin, activity: { ...coin.activity, bought: [{ ...trade, usd: null }] } });
  assert.equal(volume(), undefined);
});


test("active curve puts activity before tokenomics and exposes a single Trades/Holders switch", () => {
  const doc = render(coinScreenFixture("live"));
  const words = doc.body.textContent!;
  assert.ok(words.indexOf("Chart fixture") < words.indexOf("Recent trades fixture"));
  assert.ok(words.indexOf("Recent trades fixture") < words.indexOf("Tokenomics"));
  assert.equal(doc.querySelectorAll('[role="tablist"][aria-label="Trading activity"]').length, 1);
  assert.equal(doc.querySelector('[role="tabpanel"][hidden]')?.textContent, "Top holders fixture");
});

test("QSUI bonding progress labels both amounts in ONE", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available" && page.coin.state === "available");
  const curve = page.curve.data;
  const economics = curve.launch.economics;
  const quoteType = "0xaaffd090b57fcdcf293f7e7ec59c119acc910eeb5fc4aadfb4185fa56b6a2cb5::suipump::SUIPUMP";
  const inputs = { ...economics.inputs, quoteDecimals: 6n, quoteReserve: 4_688_518_706_588n, graduationTarget: 20_000_000_000_000n };
  const doc = render({ ...page,
    coin: { ...page.coin, data: { ...page.coin.data, quoteDecimals: 6 } },
    curve: { ...page.curve, data: { ...curve, launch: { ...curve.launch, quoteType, economics: { ...economics, inputs } } } },
  });
  doc.querySelectorAll('[aria-hidden="true"]').forEach((mark) => mark.remove());
  assert.ok(doc.body.textContent!.includes("4,688,518.7ONEof 20,000,000ONE to graduate"));
  assert.doesNotMatch(doc.body.textContent!, /SUIPUMP/);
});

test("known TSUI decimals fill missing indexed fields and unknown quote amounts stay hidden", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available" && page.coin.state === "available");
  const curve = page.curve.data;
  const economics = curve.launch.economics;
  const coin = page.coin;
  const section = page.curve;
  const missingScale = (quoteType: string) => render({ ...page,
    coin: { ...coin, data: { ...coin.data, quoteDecimals: null } },
    curve: { ...section, data: { ...curve, launch: { ...curve.launch, quoteType, economics: {
      ...economics, inputs: { ...economics.inputs, quoteDecimals: null, quoteReserve: 0n, graduationTarget: 8_000_000_000_000n },
    } } } },
  });
  const known = missingScale(CREATE_TEST_SUI_QUOTE_TYPE);
  known.querySelectorAll('[aria-hidden="true"]').forEach((mark) => mark.remove());
  const text = known.body.textContent!;
  assert.match(text, /0TSUIof 8,000TSUI to graduate/);
  assert.match(text, /Graduates toBluefin/);
  assert.doesNotMatch(text, /8000000000000/);
  const unknown = missingScale("0x123::test_sui::TEST_SUI").body.textContent!;
  assert.match(unknown, /Raise target—/);
  assert.doesNotMatch(unknown, /8000000000000/);
});

test("known deployers get an accessible badge beside the ticker without extra text", () => {
  const page = coinScreenFixture();
  const verified = render(page, true).querySelector("header")!;
  const unverified = render(page).querySelector("header")!;
  const mark = verified.querySelector('h1 [role="img"][aria-label="Known deployer"]');
  assert.ok(mark);
  assert.equal(mark.querySelector("title")?.textContent, "Known deployer");
  assert.equal(verified.querySelector("h1")?.textContent?.match(/\$FROGGY/g)?.length, 1);
  assert.equal(unverified.querySelector('[aria-label="Known deployer"]'), null);
  mark.remove();
  assert.equal(verified.textContent, unverified.textContent);
});


test("a coin missing from Home uses coin-wide volume, and a chartless page retains its venue", () => {
  const page = coinScreenFixture("migrated");
  assert.ok(page.coin.state === "available" && page.venue?.state === "available");
  const coin = page.coin.data;
  const pool = page.venue.data;
  const differentTotals = { ...page,
    coin: { ...page.coin, data: { ...coin, stats: { ...coin.stats, day: { ...coin.stats.day, volumeUsd: "1000" } } } },
    venue: { ...page.venue, data: { ...pool, stats: { ...pool.stats, day: { ...pool.stats.day, volumeUsd: "9" } } } },
  };
  const client = createTestQueryClient();
  client.setQueryData(coinsByIdsQuery([coin.coinType], "24h", undefined, true).queryKey,
    { coins: [], missing: [coin.coinType], clock_ms: 0, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, pool_volumes: {} });
  try {
    const doc = new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen(differentTotals, false, false)))).window.document;
    const overview = doc.querySelector('[aria-label="Market overview"]')!;
    assert.match(overview.textContent!, /Volume 24h\$1K/);
    assert.match(overview.textContent!, /DEXBluefin/);
    assert.equal(doc.querySelector("[data-coin-chart-header]"), null);
  } finally { client.clear(); }
});
