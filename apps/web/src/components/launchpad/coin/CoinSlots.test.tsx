import { CoinFollow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { decodeLaunchObject } from "@interest-protocol/blast-sdk/launchpad";

import type { LaunchLifecycle } from "@blast/core/modules/launchpad-contract/discovery.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import type { FreshLaunch, RecordedRoute } from "@blast/core/modules/launchpad-coin/fresh-types.ts";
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
import { createLastGood, readCoinPage, type LastGood } from "@blast/server/modules/launchpad-coin/read.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";

import type { ChartControls } from "../chart/chart-model";
import { CoinTheses } from "../theses/CoinTheses";
import type { ThesesPosting } from "../theses/theses-model";
import { coinChartOptions, coinScreenSlots, type ActivityOptions, type CoinActionSlots, type ThesesSlot } from "./CoinSlots";

test("coin follow announces the visible action for accounts and presales", () => {
  for (const callsign of [undefined, "nova"]) {
    for (const following of [false, true]) {
      const html = renderToStaticMarkup(<CoinFollow following={following} callsign={callsign} onToggle={() => {}} />);
      const action = following ? "Unfollow" : "Follow";
      assert.ok(html.includes(`aria-label="${action}${callsign ? " @nova" : ""}"`));
      assert.ok(html.includes(`aria-pressed="${following}"`));
      assert.ok(html.includes(`>${action}<`));
    }
  }
});

const NOW = 1_790_235_061_630;
const ROUTE: RecordedRoute = { venue: "bluefin", tickSpacing: 60, feeRate: 3000n, supported: true, reason: null };

type Answer = Readonly<{ status: number; body: unknown }> | "unreachable";

function infra(routes: Record<string, Answer>): MarketDataDependencies {
  return {
    origin: "https://infra.test",
    now: () => NOW,
    timeoutMs: 1_000,
    statusCacheMs: 0,
    expected: null,
    fetch: (async (input: URL | string) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/status") return Response.json({ provenance: wireProvenance(NOW) });
      const answer = routes[url.pathname] ?? { status: 404, body: errorBody("not_found", "no such pool") };
      if (answer === "unreachable") throw new TypeError("fetch failed");
      return Response.json(answer.body, { status: answer.status });
    }) as typeof fetch,
  };
}

const CURVE_PATH = `/v1/pools/blast_curve/${COIN_FIXTURE.launchId}`;
const COIN_PATH = `/v1/coins/${COIN_FIXTURE.coinType}`;
const VENUE_PATH = `/v1/pools/bluefin/${COIN_FIXTURE.venuePoolId}`;

function indexed(lifecycle: LaunchLifecycle): Record<string, Answer> {
  return {
    [CURVE_PATH]: { status: 200, body: curvePoolBody(lifecycle, NOW) },
    [COIN_PATH]: { status: 200, body: coinBody(lifecycle, NOW) },
    [VENUE_PATH]: { status: 200, body: venuePoolBody(NOW) },
  };
}

function freshAt(lifecycle: LaunchLifecycle, route: RecordedRoute = ROUTE): FreshLaunch {
  return { status: "read", launch: decodeLaunchObject(launchObjectFixture(lifecycle)), route, readAtMs: NOW };
}

async function coinPage(routes: Record<string, Answer>, fresh: FreshLaunch, lastGood: LastGood = createLastGood()): Promise<CoinPage> {
  const read = await readCoinPage(COIN_FIXTURE.launchId, { market: infra(routes), readFresh: async () => fresh, lastGood });
  if (read.kind !== "coin") throw new Error("expected a coin page");
  return read.page;
}

function text(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

type Screen = typeof coinScreenSlots;

function coinSlots(page: CoinPage, actions?: CoinActionSlots, market: Parameters<Screen>[2] = null, options: Partial<Parameters<Screen>[3]> = {}) {
  return coinScreenSlots(page, actions, market, { theses: () => null, ...options });
}

function render(page: CoinPage, actions?: CoinActionSlots) {
  const slots = coinSlots(page, actions);
  return { chart: renderToStaticMarkup(<>{slots.chart}</>), execution: renderToStaticMarkup(<>{slots.execution}</>) };
}

test("execution follows the fresh lifecycle: curve trading, bids, migration, venue", async () => {
  const actions: CoinActionSlots = {
    trade: ({ poolKey }) => <p>TRADE {poolKey}</p>,
    bid: ({ launchId, round }) => <p>BID {launchId} from {String(round.startsAtMs)} to {String(round.endsAtMs)} pot {String(round.totalQuote)}</p>,
    migration: ({ route }) => <p>MIGRATE {route.venue}</p>,
  };

  const live = text(render(await coinPage(indexed("live"), freshAt("live")), actions).execution);
  assert.ok(live.includes(`TRADE ${CURVE_POOL_KEY}`));
  assert.ok(!live.includes("MIGRATE"));

  const opening = render(await coinPage(indexed("opening_round"), freshAt("opening_round")), actions).execution;
  // The bid slot receives the fresh launch object's round, never an indexed estimate.
  assert.ok(text(opening).includes(`BID ${COIN_FIXTURE.launchId} from 1790200000000 to 1790203600000 pot 0`), text(opening));
  assert.doesNotMatch(text(opening), /Curve trading opens when the opening round settles/);
  assert.ok(!text(opening).includes("TRADE"));
  assert.match(opening, /<button[^>]*disabled=""[^>]*>Buy<\/button>/);

  const ready = render(await coinPage(indexed("migration_ready"), freshAt("migration_ready")), actions).execution;
  assert.ok(text(ready).includes("MIGRATE bluefin"));
  assert.ok(!text(ready).includes("TRADE"));

  const unsupported: RecordedRoute = { ...ROUTE, venue: "cetus", supported: false, reason: "the launch migrates through another migrators package" };
  const elsewhere = text(render(await coinPage(indexed("migration_ready"), freshAt("migration_ready", unsupported)), actions).execution);
  assert.ok(!elsewhere.includes("MIGRATE"), "no Complete migration on an unsupported route");
  assert.ok(elsewhere.includes("This app cannot complete a Cetus migration: the launch migrates through another migrators package."));

  const migrated = text(render(await coinPage(indexed("migrated"), freshAt("migrated")), actions).execution);
  assert.ok(migrated.includes(`TRADE ${VENUE_POOL_KEY}`));
});

test("default action slots are honest placeholders, never live controls", async () => {
  const live = render(await coinPage(indexed("live"), freshAt("live"))).execution;
  assert.ok(text(live).includes("Buy and sell on the bonding curve open here once trading is connected."));
  const ready = render(await coinPage(indexed("migration_ready"), freshAt("migration_ready"))).execution;
  assert.ok(text(ready).includes("Complete migration to Bluefin opens here once migration is connected."));
});

test("an indexer outage cannot offer migration once the launch object is migrated", async () => {
  const routes = { ...indexed("migrated"), [VENUE_PATH]: { status: 503, body: errorBody("not_ready", "starting") } };
  const { execution } = render(await coinPage(routes, freshAt("migrated")), { trade: () => <p>TRADE</p>, migration: () => <p>MIGRATE</p> });
  assert.match(text(execution), /Market data is catching up.*Reload/);
  assert.doesNotMatch(text(execution), /TRADE|MIGRATE|closed at migration/);
});

test("a missing venue pool after graduation keeps its distinct explanation", async () => {
  const { execution } = render(await coinPage(indexed("live"), freshAt("migrated")));
  assert.match(text(execution), /Trading on Bluefin is unavailable: no venue pool is recorded/);
  assert.doesNotMatch(text(execution), /Market data is catching up|Complete migration/);
});

test("when the index lags the launch object, the launch object decides what can be done", async () => {
  const { execution } = render(await coinPage(indexed("live"), freshAt("migration_ready")));
  assert.doesNotMatch(execution, />Buy<\/button>/);
});

test("without a fresh launch object the page explains why nothing can be traded", async () => {
  const fresh: FreshLaunch = { status: "unavailable", reason: "The launch object could not be read from Sui just now." };
  const { execution } = render(await coinPage(indexed("live"), fresh));
  assert.ok(text(execution).includes("Trading is unavailable. The launch object could not be read from Sui just now."));
  assert.match(execution, /<button[^>]*disabled=""[^>]*>Buy<\/button>/);
});

test("an unconfirmed launch's chart names no pool", async () => {
  const fresh: FreshLaunch = { status: "unavailable", reason: "The launch object could not be read from Sui just now." };
  const { chart } = render(await coinPage({ [CURVE_PATH]: "unreachable", [COIN_PATH]: "unreachable" }, fresh));
  assert.ok(!text(chart).includes("blast_curve:"));
});

test("the Holders destination reads the social holders tape, which needs no blast-infra", async () => {
  const page = await coinPage(indexed("live"), freshAt("live"));
  const markup = (shown: CoinPage, market?: Parameters<typeof coinSlots>[2]) =>
    renderToStaticMarkup(<>{coinSlots(shown, undefined, market).holders}</>);
  const holders = (shown: CoinPage, market?: Parameters<typeof coinSlots>[2]) => text(markup(shown, market));

  const reading = markup(page, { expected: null });
  assert.match(reading, /aria-busy="true" aria-label="Holders are loading"/);
  assert.doesNotMatch(text(reading), /not connected yet/);

  // The tape reads this app's own social holders route, so a page with no blast-infra origin waits
  // on the same read rather than reading Unavailable. That is the point of leaving the native snapshot.
  assert.match(markup(page), /aria-busy="true" aria-label="Holders are loading"/);

  // Before the coin type is known, or on a launch nothing confirms, holders are Unavailable, never zero.
  const unknown: CoinPage = { ...page, curve: { state: "unavailable", reason: "unreachable" }, fresh: { status: "unavailable", reason: "down" } };
  assert.match(holders(unknown, { expected: null }), /Unavailable Holders couldn’t load/);
  const unconfirmed: CoinPage = { ...page, confirmed: false };
  assert.match(holders(unconfirmed, { expected: null }), /Unavailable Holders couldn’t load/);
});

test("after the deadline by the server's read the opening slot says the round ended and waits for settlement", async () => {
  const fresh = freshAt("opening_round");
  const ended = render(await coinPage(indexed("opening_round"), { ...fresh, readAtMs: 1_790_203_600_000 } as FreshLaunch), {}).execution;
  assert.ok((/Opening round ended on 23 Sept ’26 ?\. Anyone can settle it\./).test(text(ended)), text(ended));
  const open = render(await coinPage(indexed("opening_round"), { ...fresh, readAtMs: 1_790_203_599_999 } as FreshLaunch), {}).execution;
  assert.ok(text(open).includes("Opening round: bids are open."));
});

test("the chart reads the curve and the recorded venue pool from blast-infra in the browser, around the committed migration", async () => {
  const market = { expected: null };
  const chartMarkup = (shown: CoinPage, chartControls?: ChartControls) =>
    renderToStaticMarkup(<>{coinSlots(shown, undefined, market, { chartControls }).chart}</>);
  const chart = (shown: CoinPage, chartControls?: ChartControls) => text(chartMarkup(shown, chartControls));

  const page = await coinPage(indexed("migrated"), freshAt("migrated"));
  const migrated = chart(page, { interval: "1h", range: "7d" });
  assert.match(migrated, /Bonding curve/);
  assert.doesNotMatch(migrated, /blast_curve:|bluefin:0x/);
  assert.match(migrated, /Bluefin pool/);
  assert.match(migrated, /Loading bonding curve candles…/);
  assert.match(migrated, /Loading bluefin pool candles…/);
  assert.match(chartMarkup(page), /data-marker="legend"/);
  const liveControls = { interval: "1s", range: "live" } as const;
  assert.match(chartMarkup(page, liveControls), /<option value="live" selected=""/);
  assert.doesNotMatch(migrated, /not connected yet/);

  // Before migration the curve is the only source.
  const live = chart(await coinPage(indexed("live"), freshAt("live")));
  assert.match(live, /Bonding curve/);
  assert.doesNotMatch(live, /Bluefin|Migration committed/);

  // A migration that opened no pool blast-infra tracks keeps the curve and says so.
  const curve = page.curve.state === "available" ? page.curve.data : null;
  assert.ok(curve?.launch.migration);
  const untracked: CoinPage = {
    ...page,
    source: { kind: "venue", venue: "bluefin", poolKey: null },
    curve: { ...page.curve, data: { ...curve, launch: { ...curve.launch, migration: { ...curve.launch.migration, poolKey: null } } } } as CoinPage["curve"],
  };
  assert.match(chart(untracked), /Venue pool candles couldn’t load/);
  assert.match(chartMarkup(untracked, liveControls), /<option value="24h" selected=""/);

  // An unconfirmed launch names no pool.
  const unconfirmed = chart({ ...page, confirmed: false });
  assert.match(unconfirmed, /Price chart couldn’t load/);
  assert.doesNotMatch(unconfirmed, /blast_curve:/);
});

test("the Activity destination reads the launch's activity and flow from blast-infra in the browser", async () => {
  const market = { expected: null };
  const explorer = { environment: "non-production", explorer: { baseUrl: "http://127.0.0.1:9001" } } as const;
  const activity = (shown: CoinPage, browser?: Parameters<typeof coinSlots>[2], options?: ActivityOptions) =>
    coinSlots(shown, undefined, browser, { activity: options }).activity as ReactElement<{ source?: Record<string, unknown> }>;
  const words = (element: ReactNode) => text(renderToStaticMarkup(<>{element}</>));

  const live = await coinPage(indexed("live"), freshAt("live"));
  const reading = activity(live, market, { explorer, anchor: "325910100:0:1:1" });
  assert.match(words(reading), /Loading Loading trade flow/);
  assert.match(words(reading), /Loading Loading launch activity/);
  assert.doesNotMatch(words(reading), /not connected yet|Venue trades/);
  assert.deepEqual(reading.props.source, {
    launchId: COIN_FIXTURE.launchId,
    expected: null,
    units: {
      symbol: "FROGGY",
      memeDecimals: 6,
      coinType: COIN_FIXTURE.coinType,
      iconUrl: "https://example.com/froggy.png",
      quoteSymbol: "SUI",
      quoteDecimals: 9,
      quoteType: COIN_FIXTURE.quoteType,
    },
    explorer,
    anchor: "325910100:0:1:1",
    // The chart's pools: the list's trade frames ride the chart's stream.
    livePools: [CURVE_POOL_KEY],
    publicStartMs: 1_790_200_000_000,
  });

  // After migration the venue pool's swaps are rows of the same classified list: no second list, no second read.
  const migrated = await coinPage(indexed("migrated"), freshAt("migrated"));
  assert.doesNotMatch(words(activity(migrated, market)), /Venue trades|pool's trades/);
  assert.equal(activity(migrated, market).props.source?.venue, undefined);
  assert.deepEqual(activity(migrated, market).props.source?.livePools, [CURVE_POOL_KEY, VENUE_POOL_KEY]);

  // Without blast-infra's origin or a confirmed launch, activity is Unavailable, never empty.
  assert.match(words(activity(live)), /Unavailable Launch activity couldn’t load/);
  assert.match(words(activity({ ...live, confirmed: false }, market)), /Unavailable Launch activity couldn’t load/);
});

test("the chart takes the venue pool from the committed migration, whatever the page's source names", async () => {
  const market = { expected: null };
  const migrated = await coinPage(indexed("migrated"), freshAt("migrated"));
  const both = (page: CoinPage) => {
    const slot = coinSlots(page, undefined, market).chart as ReactElement<{ page: CoinPage; market: Parameters<typeof coinChartOptions>[1]; controls: ChartControls }>;
    const options = coinChartOptions(slot.props.page, slot.props.market, slot.props.controls);
    if (typeof options === "string") return assert.fail(options);
    return { chart: text(renderToStaticMarkup(slot)), venuePoolKey: options.source.venuePoolKey, migrationPool: options.source.migration?.venuePoolKey };
  };
  const OTHER_POOL = `bluefin:0x${"c3".repeat(32)}`;
  // The curve records the migration while the coin summary still names the curve.
  const lagging = both({ ...migrated, source: { kind: "curve", poolKey: CURVE_POOL_KEY } });
  assert.equal(lagging.venuePoolKey, VENUE_POOL_KEY);
  // The page's source names another pool than the committed migration: the migration's pool wins for both.
  const other = both({ ...migrated, source: { kind: "venue", venue: "bluefin", poolKey: OTHER_POOL } });
  assert.equal(other.venuePoolKey, VENUE_POOL_KEY);
  assert.equal(other.migrationPool, VENUE_POOL_KEY);
  assert.doesNotMatch(other.chart, new RegExp(OTHER_POOL));
  // A page source that names no pool yet: the committed migration's pool serves both.
  const sourceUnknown = both({ ...migrated, source: { kind: "venue", venue: "bluefin", poolKey: null } });
  assert.equal(sourceUnknown.venuePoolKey, VENUE_POOL_KEY);
  // Without the curve's record, it falls back to the page's venue source.
  const curveDown = both({ ...migrated, curve: { state: "unavailable", reason: "unreachable" } });
  assert.equal(curveDown.venuePoolKey, VENUE_POOL_KEY);
  // Before migration it has no venue.
  const live = both(await coinPage(indexed("live"), freshAt("live")));
  assert.equal(live.venuePoolKey, null);
  assert.doesNotMatch(live.chart, /Bluefin/);
});

test("the Theses destination reads the launch's public theses and offers posting only where this app can take posts", async () => {
  const page = await coinPage(indexed("live"), freshAt("live"));
  const posting = (configured: ThesesPosting): ThesesSlot =>
    function PostingTheses({ launchId, symbol }) {
      return <CoinTheses launchId={launchId} symbol={symbol} posting={configured} />;
    };
  const theses = (shown: CoinPage, slot: ThesesSlot) =>
    text(renderToStaticMarkup(<>{coinSlots(shown, undefined, null, { theses: slot }).theses}</>));

  const open = theses(page, posting({ network: "mainnet", privyAppId: "privy-app", nonce: "n" }));
  assert.doesNotMatch(open, /Thesis are their authors' claims, not Blast's/);
  assert.match(open, /Loading Fetching thesis…/);
  assert.match(open, /Sign in to post a thesis/);
  assert.doesNotMatch(open, /not connected yet/);
  const walletOnly = theses(page, posting({ network: "mainnet", privyAppId: null, nonce: "n" }));
  assert.match(walletOnly, /Sign in to post a thesis/);
  assert.doesNotMatch(walletOnly, /Post with Privy/);

  let asked: unknown = null;
  coinSlots(page, undefined, null, { theses: (launch) => void (asked = launch) });
  assert.deepEqual(asked, { launchId: COIN_FIXTURE.launchId, symbol: "FROGGY" }, "the slot names the launch and its ticker");

  const unconfirmed: CoinPage = { ...page, confirmed: false };
  assert.match(theses(unconfirmed, () => null), /Unavailable Thesis couldn’t load/);
});
