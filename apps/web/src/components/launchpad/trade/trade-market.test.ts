import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { decodeLaunchObject } from "@interest-protocol/blast-sdk/launchpad";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { LaunchLifecycle } from "@blast/core/modules/launchpad-contract/discovery.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { createLastGood, readCoinPage } from "@blast/server/modules/launchpad-coin/read.ts";
import {
  COIN_FIXTURE,
  CURVE_POOL_KEY,
  VENUE_POOL_KEY,
  coinBody,
  curvePoolBody,
  errorBody,
  launchObjectFixture,
  venuePoolBody,
  wireProvenance,
} from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { sameOriginFetch, testMarketRoutes } from "../../../../test/fixtures/modules/launchpad-market/testing.ts";
import { fixtureCoinMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { browserMarketDependencies } from "../blast-infra-browser.ts";
import { chartPoolKeys } from "../chart/chart-client.ts";
import { coinChartOptions } from "../coin/coin-chart-options.ts";
import { readTradeMarket, type TradeMarket } from "./trade-market.ts";

const ORIGIN = "https://infra.test";
const NOW = 1_790_235_061_630;
const SALE_COIN = `0x${"5a".repeat(32)}::sale::SALE`;
const SALE_ID = `0x${"5b".repeat(32)}`;
const POOL_ID = `0x${"5c".repeat(32)}`;
const UNKNOWN_COIN = `0x${"5d".repeat(32)}::stray::STRAY`;
const EVERYTHING = { interval: "1h", range: "all" } as const;

type Reply = Response | (() => never);
const notFound = () => Response.json(errorBody("not_found", "no such coin"), { status: 404 });

/** blast-infra with these answers, the paths it was asked, and both ways to it: the server's own, and the browser's through this site's routes. */
function infra(answers: Readonly<Record<string, () => Reply>>) {
  const asked: string[] = [];
  const fetcher = (async (input: URL | string) => {
    const { pathname } = new URL(String(input));
    if (pathname === "/v1/status") return Response.json({ provenance: wireProvenance(NOW) });
    asked.push(pathname);
    const reply = answers[pathname]?.() ?? notFound();
    return typeof reply === "function" ? reply() : reply;
  }) as typeof fetch;
  const server: MarketDataDependencies = { origin: ORIGIN, fetch: fetcher, now: () => NOW, timeoutMs: 1_000, statusCacheMs: 0, expected: null };
  const browser = { ...browserMarketDependencies(null, sameOriginFetch(testMarketRoutes(ORIGIN, { apiKey: null, fetch: fetcher })), () => NOW), statusCacheMs: 0 };
  return { asked, server, browser };
}

const COIN_PATH = `/v1/coins/${COIN_FIXTURE.coinType}`;
const CURVE_PATH = `/v1/pools/blast_curve/${COIN_FIXTURE.launchId}`;
const launchAt = (lifecycle: LaunchLifecycle, coinKnows = lifecycle) => ({
  [COIN_PATH]: () => Response.json(coinBody(coinKnows, NOW)),
  [CURVE_PATH]: () => Response.json(curvePoolBody(lifecycle, NOW)),
  [`/v1/pools/bluefin/${COIN_FIXTURE.venuePoolId}`]: () => Response.json(venuePoolBody(NOW)),
});

/** Home's coin market route, and the paths it was asked. */
function home(t: TestContext, reply: () => Response) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return reply();
  });
  return asked;
}

const read = (coinType: string, market: MarketDataDependencies) => readTradeMarket(coinType, market, new AbortController().signal);

function launchOf(market: TradeMarket) {
  assert.ok(market.kind === "launch");
  return market;
}

for (const lifecycle of ["opening_round", "live", "migration_ready", "migrated"] as const) {
  test(`the browser gives a launch that is ${lifecycle} the chart its coin page gives it, from two reads`, async () => {
    const { asked, server, browser } = infra(launchAt(lifecycle));
    const market = launchOf(await read(COIN_FIXTURE.coinType, browser));
    assert.deepEqual(asked, [COIN_PATH, CURVE_PATH]);
    assert.equal(market.onCurve, lifecycle !== "migrated");

    const fresh = { status: "read", launch: decodeLaunchObject(launchObjectFixture(lifecycle)), route: { venue: "bluefin", tickSpacing: 60, feeRate: 3000n, supported: true, reason: null }, readAtMs: NOW } as const;
    const page = await readCoinPage(COIN_FIXTURE.launchId, { market: server, readFresh: async () => fresh, lastGood: createLastGood() });
    assert.ok(page.kind === "coin");
    const chart = coinChartOptions(market.page, { expected: null }, EVERYTHING);
    assert.deepEqual(chart, coinChartOptions(page.page, { expected: null }, EVERYTHING));
    assert.ok(typeof chart !== "string");
    assert.equal(chart.source.quoteType, COIN_FIXTURE.quoteType);
    assert.deepEqual(chartPoolKeys(chart.source, EVERYTHING, NOW), lifecycle === "migrated" ? [CURVE_POOL_KEY, VENUE_POOL_KEY] : [CURVE_POOL_KEY]);
  });
}

test("a graduation counts as soon as one of the two reads knows of it", async () => {
  for (const answers of [launchAt("migrated", "live"), launchAt("live", "migrated")]) {
    const market = launchOf(await read(COIN_FIXTURE.coinType, infra(answers).browser));
    assert.equal(market.onCurve, false);
    const chart = coinChartOptions(market.page, { expected: null }, EVERYTHING);
    assert.ok(typeof chart !== "string");
    assert.equal(chart.source.venuePoolKey, VENUE_POOL_KEY);
  }
});

test("a sale coin's pool, pair coin and decimals come from Home's market read", async (t) => {
  const pool = (venue: string) => fixtureCoinMarket({ coin_type: SALE_COIN, presale_id: SALE_ID, decimals: 6, quote: { type: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 }, pool: { id: POOL_ID, venue, coin_atoms: "1", quote_atoms: "1", as_of_ms: 0 } });
  let body = pool("cetus");
  const asked = home(t, () => Response.json(body));
  const sale = { kind: "pool", presaleId: SALE_ID, decimals: 6, quote: { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 } } as const;
  assert.deepEqual(await read(SALE_COIN, infra({}).browser), { ...sale, poolKey: `cetus:${POOL_ID}` });
  assert.deepEqual(asked, [`/api/social/home/market?coin=${encodeURIComponent(SALE_COIN)}&pool_price=1`]);
  // A venue without price history still trades. It has no chart.
  body = pool("aftermath");
  assert.deepEqual(await read(SALE_COIN, infra({}).browser), { ...sale, poolKey: null });
});

test("a sale coin blast-infra already knows, on no curve, still takes its sale's pool", async (t) => {
  home(t, () => Response.json(fixtureCoinMarket({ coin_type: SALE_COIN, presale_id: SALE_ID, pool: { id: POOL_ID, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: 0 } })));
  const known = { ...coinBody("migrated", NOW), coin: SALE_COIN, pools: [VENUE_POOL_KEY] };
  const market = await read(SALE_COIN, infra({ [`/v1/coins/${SALE_COIN}`]: () => Response.json(known) }).browser);
  assert.ok(market.kind === "pool");
  assert.deepEqual([market.presaleId, market.poolKey], [SALE_ID, `cetus:${POOL_ID}`]);
});

test("a listed coin and SUI are answered by the coin list, with no request", async (t) => {
  const asked = home(t, notFound);
  const { asked: infraAsked, browser } = infra({});
  for (const [coinType, quote] of [[listedType("BELL"), SUI_COIN_TYPE], [listedType("vaultBTC"), USDC_COIN_TYPE], [SUI_COIN_TYPE, USDC_COIN_TYPE]] as const) {
    const market = await read(coinType, browser);
    assert.ok(market.kind === "pool" && market.poolKey !== null);
    assert.equal(market.quote.coinType, quote);
  }
  assert.deepEqual([...asked, ...infraAsked], []);
});

test("a coin nobody here follows is untracked only when both reads say so", async (t) => {
  let reply = notFound;
  home(t, () => reply());
  assert.deepEqual(await read(UNKNOWN_COIN, infra({}).browser), { kind: "untracked" });
  // Listed, but with no pool of its own: the same as its coin page.
  assert.deepEqual(await read(listedType("HARBOR"), infra({}).browser), { kind: "untracked" });
  // Home knows the coin as a launch, and blast-infra does not yet.
  reply = () => Response.json(fixtureCoinMarket({ coin_type: UNKNOWN_COIN, presale_id: null }));
  await assert.rejects(read(UNKNOWN_COIN, infra({}).browser));
  reply = () => Response.json({ error: "down" }, { status: 503 });
  await assert.rejects(read(UNKNOWN_COIN, infra({}).browser));
});

test("a launch that cannot be read is an error, never a coin without a pool", async (t) => {
  const asked = home(t, notFound);
  const down = () => Response.json(errorBody("not_ready", "starting"), { status: 503 });
  const busy = () => Response.json(errorBody("rate_limited", "slow down"), { status: 429 });
  const unreachable = () => () => { throw new TypeError("fetch failed"); };
  for (const failed of [down, busy, unreachable]) {
    await assert.rejects(read(COIN_FIXTURE.coinType, infra({ ...launchAt("live"), [COIN_PATH]: failed }).browser));
    await assert.rejects(read(COIN_FIXTURE.coinType, infra({ ...launchAt("live"), [CURVE_PATH]: failed }).browser));
  }
  assert.deepEqual(asked, []);
});
