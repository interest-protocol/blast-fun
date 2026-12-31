import { CoinReturnStrip } from "#web/components/blast-ui/blocks/coin/CoinReturnStrip.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { PressureBar } from "./CoinPageParts.tsx";
import { BondingCoinScreen } from "./BondingCoinScreen.tsx";
import { CoinExecution } from "#web/components/launchpad/coin/CoinExecution.tsx";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinScreenFixture } from "../../../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { coinOpensQuery } from "#web/components/social/prices/use-coin-returns.ts";
import { coinsByIdsQuery } from "#web/components/social/coin-home/home-client.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { rangeMoves } from "../../../../test/fixtures/social/range-tiles.ts";

/**
 * Every figure here is unlike every other, on purpose. A row wired to the wrong source does not
 * merely look odd in these tests, it prints a number that belongs to another fact, so the
 * assertions below fail. That is the whole point: the shape of this row was already covered, and
 * seven deliberate miswirings passed the suite that covered it.
 */
const FIGURES = {
  liquidityUsd: "11000",
  fdvUsd: "22000",
  buyers: 3,
  sellers: 7,
  top10Bps: 1_234,
  devBps: 4_321,
  boughtUsd: "900",
  soldUsd: "100",
} as const;

function trade(usd: string | null) {
  return { quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "1000000000", usd, usd_complete: true };
}

function row(coinType: string, over: Partial<HomeCoin> = {}): HomeCoin {
  const market = fixtureMarket();
  return {
    ...market,
    presale_id: null,
    coin_type: coinType,
    fdv_usd: FIGURES.fdvUsd,
    pool_liquidity: { usd: FIGURES.liquidityUsd, usd_complete: true },
    trader_stats: {
      top10_bps: FIGURES.top10Bps,
      dev: { bps: FIGURES.devBps, sold: false },
      net_usd: null,
    },
    activity: {
      ...market.activity,
      buyers: FIGURES.buyers,
      sellers: FIGURES.sellers,
      bought: [trade(FIGURES.boughtUsd)],
      sold: [trade(FIGURES.soldUsd)],
    },
    ...over,
  } as HomeCoin;
}

function screen(page: CoinPage) {
  return <BondingCoinScreen page={page} details={{ tagline: "A permanent coin", iconUrl: undefined, cover: null, links: [] }} slots={{
    chart: <CoinReturnStrip active="all" onRange={() => {}} />, execution: <CoinExecution page={page} />,
    activity: <p>Trades fixture</p>, holders: <p>Holders fixture</p>,
    theses: <p>Theses fixture</p>, market: null, overview: null, discovery: null,
  }} />;
}

function paint(over: Partial<HomeCoin> = {}, lifecycle: Parameters<typeof coinScreenFixture>[0] = "migrated", moves?: Partial<Record<"1h" | "6h" | "24h" | "7d" | "30d" | "all", number | null>>, { highUsd, author = null }: Readonly<{ highUsd?: number | null; author?: { callsign: string; avatarUrl: string | null } | null }> = {}) {
  const page = coinScreenFixture(lifecycle);
  assert.ok(page.curve.state === "available");
  const coinType = page.curve.data.launch.coinType;
  const client = createTestQueryClient();
  // Largest holder waits for the Dev profile before judging an account holder.
  assert.ok(page.coin.state === "available" && page.coin.data.dev);
  client.setQueryData(["coin-dev-profile", page.coin.data.dev, "now"], author);
  client.setQueryData(
    coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey,
    // The page's own count is the newer one: 212, where Home's says 102.
    { coins: [row(coinType, { holders_as_of_ms: page.coin.provenance.timestampMs! - 1, ...over })], missing: [], clock_ms: 0, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, pool_volumes: {} },
  );
  if (moves) {
    const now = Date.now();
    // The opening price each move is measured from, for a price of $1 now.
    const open = (range: keyof typeof moves) => moves[range] == null ? null : (1 / (1 + moves[range] / 10_000)).toFixed(18);
    client.setQueryData(coinOpensQuery(coinType).queryKey, { clockMs: now, asOf: { checkpoint: 0, timestamp_ms: Date.now(), lag_ms: 0 }, price: {
      presale_id: null, coin_type: coinType, tier: "5m", from_ms: 0, points: [], price_usd: "1", price_as_of_ms: now,
      price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
      opens: { "1h": open("1h"), "6h": open("6h"), "24h": open("24h"), "7d": open("7d"), "30d": open("30d") },
    } });
    client.setQueryData(["coin-all-time-high", coinType], { price: "1", usd: null, firstUsd: moves.all == null ? null : Number(open("all")) / 10 ** 6 });
  }
  if (highUsd !== undefined) client.setQueryData(["coin-all-time-high", coinType], { price: "1", usd: highUsd, firstUsd: null });
  return new JSDOM(renderToStaticMarkup(withQueryClient(client, screen(page)))).window.document;
}

function chips(doc: Document): readonly string[] {
  return rangeMoves(doc);
}

/** A fact in the desktop header's line (Liquidity, 24h volume, Holders) or the row under the chart. */
function cell(doc: Document, label: string): string | undefined {
  return [...doc.querySelectorAll('[data-header-facts] dt, [aria-label="Market overview"] dt')]
    .find((one) => one.textContent === label)?.parentElement?.textContent;
}

function verdictOf(doc: Document): string | null {
  // The level alone: the reason after it ("High risk · dev holds 43.0%") has tests of its own.
  return doc.querySelector('#coin-checks[data-state]')?.textContent?.split(" · ")[0] ?? null;
}

function checkRow(doc: Document, label: string): string | undefined {
  const panel = doc.querySelector('[aria-labelledby="coin-checks"]');
  return [...(panel?.querySelectorAll("dt") ?? [])].find((one) => one.textContent === label)?.parentElement?.textContent;
}


test("chart shortcuts keep zero distinct from a missing return", () => {
  const doc = paint({}, "migrated", { "1h": 120, "6h": -340, "24h": 500, "7d": 810, "30d": -1250, all: 0 });
  const shown = chips(doc);
  assert.ok(shown[0]?.startsWith("1D"));
  assert.equal(shown.slice(1).join(" "), "1W+8.10% 1M−12.5% 3M— 1Y— Launch0.00%");
  assert.match(doc.querySelector('[data-return-window="24h"]')!.getAttribute("aria-label")!, /1h [+]1.20%.*6h −3.40%/);
  assert.equal(doc.querySelector("[data-coin-chart-header] [class*='priceChange']"), null);
});

test("the dev's picture opens their profile wherever the page names them; a dev with no profile has none", () => {
  const avatarUrl = "https://images.example/nova.png";
  const bylines = [...paint({}, "migrated", undefined, { author: { callsign: "nova", avatarUrl } }).querySelectorAll('[class*="creator"]')]
    .filter((one) => one.textContent?.startsWith("Dev"));
  assert.ok(bylines.length > 1);
  for (const byline of bylines) {
    assert.match(byline.textContent!, /@nova/);
    const link = byline.querySelector('a[href="/@nova"]');
    assert.equal(link?.getAttribute("aria-label"), "View profile for @nova");
    assert.ok(link?.querySelector(`img[src="${avatarUrl}"]`));
  }
  assert.equal(paint().querySelector('a[aria-label^="View profile for"]'), null);
  const room = (author?: { callsign: string; avatarUrl: string | null }) => paint({}, "live", undefined, { author }).querySelector("[data-coin-chart-header] .creator")?.classList.contains("pictureRoom");
  assert.deepEqual([room(), room({ callsign: "nova", avatarUrl: null })], [true, false], "the picture's place is kept until it lands");
  assert.ok(paint({}, "live").querySelector('[data-coin-chart-header] .addresses > [href="#promote"] + .creator:last-child'), "last in its row, so its late picture moves nothing and a missing one leaves no hole");
});

test("a missing return is a dash, a return still being read is blank, and both keep the shortcut", () => {
  const doc = paint({}, "migrated", { "1h": 120, "6h": 10, "24h": 15, "7d": 20, "30d": 30 });
  assert.equal(chips(doc).at(-1), "Launch—");
  assert.equal(doc.querySelectorAll("button[data-return-window]:enabled").length, 6);
  assert.equal(chips(paint()).at(-1), "Launch");
});

test("a period before the first price stays reachable without inventing a return", () => {
  const doc = paint({}, "migrated", { "1h": 120, "6h": -340, "24h": 500, "7d": null, "30d": null, all: 6200 });
  assert.deepEqual([...doc.querySelectorAll("[data-return-window]")].map((tile) => tile.getAttribute("data-return-window")), ["24h", "7d", "30d", "90d", "365d", "all"]);
  assert.deepEqual(chips(doc).slice(1), ["1W", "1M", "3M—", "1Y—", "Launch+62%"]);
});

// Breakage 4: Liquidity drawn from the FDV. Both are dollars and both shorten to "$NNK", so only a
// fixture where they differ can tell them apart.
test("Liquidity is the pool's depth, and never the valuation standing next to it", () => {
  const doc = paint();
  assert.equal(cell(doc, "Liquidity"), "Liquidity$11K");
  assert.notEqual(cell(doc, "FDV"), "FDV$11K");
  // The same figure reaches the Checks panel, so one number cannot read two ways on one screen.
  assert.equal(checkRow(doc, "Liq"), "Liq$11KPool liquidity");
});

// Breakage 2: Buyers drawn from the sellers. Both are small whole numbers; only distinct ones catch it.
//
// It is also the cell that must stay on the read. The frame carries a `buyers` field for the same
// window, but a graduated coin's curve has stopped trading and reports 0 there while the read still
// counts the wallets that bought on the pool -- and `0 ?? 37` is `0`. The two are different counts
// over different venues; this one spans the coin's whole life.
test("Buyers counts the wallets that bought, not the ones that sold", () => {
  const doc = paint();
  assert.equal(cell(doc, "Buyers"), "Buyers3");
  assert.notEqual(cell(doc, "Buyers"), "Buyers7");
});

// Breakage 3: Top drawn from the dev's share. Both are basis points through one formatter.
test("Top 10 is the ten largest holders' share, not the dev's", () => {
  const doc = paint();
  assert.equal(cell(doc, "Top 10"), "Top 1012%");
  assert.equal(checkRow(doc, "Top 10"), "Top 1012%Top 10 holders own 12%");
  assert.equal(checkRow(doc, "Dev"), "DevHolds 43.2% · hasn\u2019t soldThe dev holds 43.2% and has never sold");
});

// A phone hides the rule in this narrow cell, so its name must carry it for the tap and for a screen reader.
test("Top 10's cell says out loud which wallets it leaves out", () => {
  const doc = paint({ trader_stats: { top10_bps: FIGURES.top10Bps, top10_excludes_services: true, dev: { bps: FIGURES.devBps, sold: false }, net_usd: null } as HomeCoin["trader_stats"] });
  assert.equal(cell(doc, "Top 10 excl. services"), "Top 10 excl. services12%");
  const name = doc.querySelector('[data-market-fact="Top 10 excl. services"] dt button')?.getAttribute("aria-label");
  assert.match(name ?? "", /^Top 10 excl\. services\. .*leaving out Blast, burn, router/);
});

/*
 * A coin still filling its curve does not draw this row at all, and that is the board's answer.
 *
 * Written because nothing had exercised the curve lifecycle here and "it is the same `rowFigures`
 * path" looked like enough -- it was not. The row is the migrated page's: a curve coin gets the
 * bonding progress block in its place, which is what `Coin.dc.html` draws and what the figures
 * support. Liquidity is the reason it has to be this way round and not a row with dashes in it: a
 * coin on its curve has no pool, so there is no depth to report, which is not a depth of zero.
 *
 * The chips and the pressure band are in the chart card and are drawn for both, so this is a
 * statement about the row, not about live figures on a curve coin.
 */
test("a coin still on its curve draws the progress block, not the market row", () => {
  const doc = paint({}, "live", { "1h": 120 });
  assert.equal(doc.querySelector('[aria-label="Market overview"]'), null);
  assert.equal(cell(doc, "Buyers"), undefined, "no row, so no cell -- not a cell with a dash in it");
  assert.ok(doc.querySelector('[aria-label="Launch progress"]'), "the progress block stands in its place");
  // The windows still move: the chips ride the chart header, which both lifecycles draw.
  assert.ok(doc.querySelector('[data-return-window="24h"]')?.getAttribute("aria-label")?.includes("1h +1.20%"), "the move chips are drawn on a curve coin too");
});

// The facts, pinned whole and in order: a fact that moves, changes name or quietly leaves shows up here.
// On desktop the header carries volume and holders beside the cap and the price; the row keeps the rest, so none repeats.
test("the header reads volume and holders, and the row the rest, each figure against its own label", () => {
  const doc = paint();
  assert.equal(doc.querySelector("[data-header-facts]")?.textContent, "24h volume$1KHolders212USD high00.0K", "The high keeps its place while the trade history is read");
  const row = [...doc.querySelectorAll('[aria-label="Market overview"] [data-market-fact]:not([data-in-header])')];
  assert.equal(row.map((one) => one.textContent).join(""), "Liquidity$11KBuyers3Top 1012%FDV$53.9K");
});

// Breakages 1 and 5: the bar drawn the wrong way round, and the wallet counts swapped between its
// sides. 900 bought against 100 sold is 90% buying by 3 wallets; inverted it reads 10% by 7.
test("the bar's buying side is the buying side, dollars and wallets both", () => {
  const doc = paint();
  const buy = doc.querySelector('[class*="pressureBuy"][class*="pressure"]') ?? doc.querySelector("rect[class*=pressureBuy]");
  const sell = doc.querySelector("rect[class*=pressureSell]");
  assert.equal(buy?.getAttribute("x"), "0", "the buying rect starts at the left edge");
  assert.equal(buy?.getAttribute("width"), "90", "900 bought of 1,000 is 90% of the track");
  assert.equal(sell?.getAttribute("x"), "90");
  assert.equal(sell?.getAttribute("width"), "10");
  const buySide = doc.querySelector('[class*="pressureBuySide"]')?.textContent;
  const sellSide = doc.querySelector('[class*="pressureSellSide"]')?.textContent;
  assert.equal(buySide, "Buying $9003 wallets", "the buying side carries the buyers");
  assert.equal(sellSide, "7 wallets$100 Selling", "the selling side carries the sellers");
  const spoken = doc.querySelector("svg[class*=pressureTrack]")?.getAttribute("aria-label");
  assert.equal(spoken, "Buying 90% of the window's dollars, selling 10%");
});

// The board's middle figure. 900 bought against 100 sold is a net of +$800, and the window it is of
// comes from the read, not from whatever range the chart is drawing: a trader who reads "net +$800"
// under a weekly chart will take it for the week unless the line says which window it is.
test("the net says which way the window leaned, and which window", () => {
  const net = paint().querySelector('[class*="pressureNet"]')?.textContent;
  assert.equal(net, `Net +$800 \u00b7 ${fixtureMarket().activity.window}`);
});

// A net of nothing carries no sign: a window that bought and sold the same did not lean, and "+$0"
// says it leaned up. A losing window carries a true minus, not a hyphen, beside the percentages.
test("a flat window and a selling window read as themselves", () => {
  const same = { ...fixtureMarket().activity, buyers: 1, sellers: 1, bought: [trade("500")], sold: [trade("500")] };
  assert.match(paint({ activity: same }).querySelector('[class*="pressureNet"]')?.textContent ?? "", /^Net \$0 /);
  const down = { ...same, bought: [trade("100")], sold: [trade("900")] };
  assert.match(paint({ activity: down }).querySelector('[class*="pressureNet"]')?.textContent ?? "", /^Net \u2212\$800 /);
});

// Breakage 3 of the bar: an unpriced side counted as nothing. Four wallets sold and the read could
// price none of it; the old sum called that $0 and printed "100% buying", over a window that was
// not bought at all.
test("a side the read could not price is not a side that sold nothing", () => {
  const doc = paint({ activity: { ...fixtureMarket().activity, buyers: 1, sellers: 4, bought: [trade("900")], sold: [trade(null)] } });
  assert.equal(doc.querySelector("rect[class*=pressureBuy]"), null, "no split can be stated, so no bar is drawn");
  assert.doesNotMatch(doc.body.textContent ?? "", /100% buying/);
  assert.doesNotMatch(doc.body.textContent ?? "", /Net /, "and no net, which would be the same claim in dollars");
  // The band still holds its height, so the chart above it does not drop when a later read lands.
  // It holds it by carrying the filled row's own three cells, blank: a single blank span agreed with
  // the filled row only while that row stayed one line, and measured at a 534px card it did not.
  const band = doc.querySelector("[class*=pressure][data-empty]");
  assert.ok(band, "the empty band keeps its place");
  assert.equal(band.querySelectorAll('[class*="pressureBuySide"], [class*="pressureNet"], [class*="pressureSellSide"]').length, 3);
});

// Home groups trades by quote coin. A missing or incomplete sum cannot tell us how many trades it covers.
test("a partly priced window shows the priced subtotal without guessing how many trades were omitted", () => {
  for (const bought of [
    [trade("900"), { ...trade(null), quote_type: "0x3::usdc::USDC", quote_symbol: "USDC", quote_decimals: 6, usd_complete: false }],
    [{ ...trade("900"), usd_complete: false }],
  ]) {
    const doc = paint({ activity: { ...fixtureMarket().activity, buyers: 2, sellers: 2, bought, sold: [trade("100")] } });
    assert.equal(doc.querySelector('[class*="pressureBuySide"]')?.textContent, "Buying $9002 wallets");
    assert.equal(doc.querySelector('[class*="pressureNote"]')?.textContent, "Some trades left out: no price");
    assert.doesNotMatch(doc.body.textContent ?? "", /\d+ trades? left out/);
  }
});

test("a pressure window with individual trades gives the exact number it could not price", () => {
  for (const unpriced of [1, 2]) {
    const pressure = { bought: 900, sold: 100, buyers: 2, sellers: 2, unpriced, window: "last 5 trades" };
    const doc = new JSDOM(renderToStaticMarkup(<PressureBar pressure={pressure} />)).window.document;
    assert.equal(doc.querySelector('[class*="pressureNote"]')?.textContent, unpriced === 1 ? "1 trade left out: no price" : "2 trades left out: no price");
  }
});

// Breakages 6 and 7: the bands moved, and the verdict words swapped between states. Each case sits
// on an edge, so a band that shifts by one basis point in either direction changes a word here.
test("the bands and their words, on the edges", () => {
  const clean = { bps: 400, sold: false };
  const stats = (top10Bps: number, dev: { bps: number; sold: boolean }) =>
    paint({ trader_stats: { top10_bps: top10Bps, dev, net_usd: null } });
  assert.equal(verdictOf(stats(2_499, clean)), "Low risk", "2,499bps of top-ten is the last clean reading");
  assert.equal(verdictOf(stats(2_500, clean)), "Medium risk", "a basis point past it is watched");
  assert.equal(verdictOf(stats(3_999, clean)), "Medium risk", "3,999bps is the last watched reading");
  assert.equal(verdictOf(stats(4_000, clean)), "High risk", "past it, risky");
  assert.equal(verdictOf(stats(1_000, { bps: 499, sold: false })), "Low risk", "499bps of dev is clean");
  assert.equal(verdictOf(stats(1_000, { bps: 500, sold: false })), "Medium risk");
  assert.equal(verdictOf(stats(1_000, { bps: 1_199, sold: false })), "Medium risk", "1,199bps of dev is the last watched reading");
  assert.equal(verdictOf(stats(1_000, { bps: 1_200, sold: false })), "High risk");
  // Jose, 2026-12-19: holding first, then selling. A sale has no band of its own until the indexer
  // gives what the dev bought, so a dev holding 0.1% who sold is judged on the 0.1%.
  assert.equal(verdictOf(stats(1_000, { bps: 10, sold: true })), "Low risk");
  assert.equal(checkRow(paint({ trader_stats: { top10_bps: 1_000, dev: { bps: 10, sold: true }, net_usd: null } }), "Dev"), "DevHolds 0.1% · soldThe dev holds 0.1% and has sold");
  assert.equal(checkRow(paint({ trader_stats: { top10_bps: 1_000, dev: { bps: 0, sold: true }, net_usd: null } }), "Dev"), "DevHolds 0% · soldThe dev holds 0% and has sold");
  assert.equal(checkRow(paint({ trader_stats: { top10_bps: 1_000, dev: { bps: 510, sold: false }, net_usd: null } }), "Dev"), "DevHolds 5.1% · hasn\u2019t soldThe dev holds 5.1% and has never sold");
  const held = paint({ trader_stats: { top10_bps: 1_000, dev: { bps: 3_480, sold: true }, net_usd: null } });
  assert.equal(verdictOf(held), "High risk");
  assert.match(checkRow(held, "Dev") ?? "", /DevHolds 34\.8% · sold/);
});

// A check with no figure is not shown (Jose's risk rules): a sale's coin has no launcher to measure,
// and a coin with no holder rows has no largest holder. Neither draws a row; the level stands on the rest.
test("a check with no figure draws no row, and the level stands on the rest", () => {
  const doc = paint({ trader_stats: { top10_bps: 1_234, dev: null, net_usd: null } });
  assert.equal(checkRow(doc, "Dev"), undefined);
  assert.equal(verdictOf(doc), "Low risk");
  const empty = paint({ top_holders: { holders: [], share_bps: null }, trader_stats: { top10_bps: 1_234, dev: null, net_usd: null } });
  assert.equal(checkRow(empty, "Largest holder"), undefined);
});

test("USD high is the chart's own high at the supply in circulation, and a coin without one has no figure", () => {
  const figure = (usd: number | null) => paint({}, "migrated", undefined, { highUsd: usd }).querySelector('[data-market-fact="USD high"] dd')?.textContent;
  assert.match(figure(1e-6) ?? "", /^\$/);
  assert.equal(figure(null), "—No figure");
});

test("USD high keeps the historical cap for a chart without dollars, and explains gaps", () => {
  for (const complete of [true, false]) {
    const doc = paint({ recorded_high: { usd: "41000", at_ms: Date.UTC(2026, 11, 12, 10, 4, 8), all_stamped: complete } }, "migrated", undefined, { highUsd: null });
    const high = doc.querySelector('[data-market-fact="USD high"] button')!;
    assert.equal(high.textContent, complete ? "$41K" : "$41K*");
    const note = high.getAttribute("aria-description")!;
    assert.match(note, /2026-12-12 10:04:08 UTC/);
    assert.equal(note.includes("Some trades have no USD price"), !complete);
  }
});
