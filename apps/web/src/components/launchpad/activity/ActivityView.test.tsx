import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { ChartMarketCapSupply } from "../chart/chart-market-cap.ts";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { use } from "react";

import { classifiedActivityBody, fixtureDigest, FIXTURE_ALLOCATION_DESTINATION, FIXTURE_TREASURY } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/activity-fixtures.ts";
import { COIN_FIXTURE, curvePoolBody } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { activityAnchor, isActivityTrade, parseClassifiedActivityPage, parseCurveFlow, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { LaunchLifecycle } from "@blast/core/modules/launchpad-contract/discovery.ts";
import { parseInfraProvenance } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { parseTraderProfilesRequest, parseTradeTraderRequest, traderProfileKey, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { explorerAccountUrl } from "@blast/core/lib/explorer.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";

import { NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { withoutCoinPictures } from "../../../../test/fixtures/generated-picture.ts";
import { installTestDom, recordClipboardWrites, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import {
  activityKey,
  afterFlow,
  afterMore,
  afterRefresh,
  INITIAL_FLOW,
  initialList,
  type FlowState,
  type ListState,
} from "./activity-model";
import { profileAt, rememberProfiles } from "#web/components/charts/kline/people-bubbles.ts";
import { WalletTradesProvider, useLatestActivityTrade, useWalletSellReturns } from "./wallet-trades";
import { ActivityView, TradeList, type ActivityViewProps } from "./ActivityView";
import { CoinActivity } from "./LaunchpadActivity";

const NOW = 1_790_235_061_630;
const UNITS = {
  symbol: "FROGGY",
  memeDecimals: 6,
  coinType: COIN_FIXTURE.coinType,
  quoteSymbol: "SUI",
  quoteDecimals: 9,
  quoteType: COIN_FIXTURE.quoteType,
};
const EXPLORER = { environment: NON_PRODUCTION_MANIFEST.environment, explorer: NON_PRODUCTION_MANIFEST.explorer } as const;

function activity(lifecycle: LaunchLifecycle, lagMs?: number): ListState<ActivityRow> {
  const body = classifiedActivityBody(lifecycle, { limit: 100 }, NOW, lagMs);
  const page = parseClassifiedActivityPage(COIN_FIXTURE.launchId, body);
  return afterRefresh(
    initialList<ActivityRow>(),
    { kind: "rows", rows: page.activity, next: page.nextCursor, provenance: parseInfraProvenance(body.provenance), lagging: (lagMs ?? 0) > 30_000 },
    activityKey,
  );
}

function flow(lifecycle: LaunchLifecycle = "live"): FlowState {
  const body = curvePoolBody(lifecycle, NOW);
  return afterFlow(INITIAL_FLOW, {
    kind: "flow",
    flow: parseCurveFlow(COIN_FIXTURE.launchId, body),
    provenance: parseInfraProvenance(body.provenance),
    lagging: false,
  });
}

function activityView(overrides: Partial<ActivityViewProps>) {
  const props: ActivityViewProps = {
    launchId: COIN_FIXTURE.launchId,
    activity: activity("migrated"),
    flow: flow(),
    window: "24h",
    units: UNITS,
    explorer: EXPLORER,
    anchor: null,
    pending: null,
    onRefresh: () => {},
    onMoreActivity: () => {},
    onShowNewerActivity: () => {},
    onWindow: () => {},
    ...overrides,
  };
  return <ActivityView {...props} />;
}

function activityElement(overrides: Partial<ActivityViewProps>, deployer: string | null = null) {
  return <WalletTradesProvider deployer={deployer}>{activityView(overrides)}</WalletTradesProvider>;
}

function render(overrides: Partial<ActivityViewProps> = {}, deployer: string | null = null) {
  return renderToStaticMarkup(activityElement(overrides, deployer));
}

function text(html: string) {
  return withoutCoinPictures(html).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

/** The activity table row of `position`, each cell's text by its column header. */
function cells(html: string, position: string): Record<string, string> {
  const start = html.indexOf(`id="activity-${position}"`);
  assert.ok(start >= 0, `row ${position}`);
  const row = html.slice(start, html.indexOf("</tr>", start));
  const texts = [...row.matchAll(/<(th|td)[^>]*>([\s\S]*?)<\/\1>/g)].map((match) => text(match[2]!));
  const headers = ["Event", "Date", "Where", "Address", "Amounts", "Transaction"];
  assert.equal(texts.length, headers.length, `row ${position} cells`);
  return Object.fromEntries(headers.map((header, index) => [header, texts[index]!]));
}

/** The text of the activity table row of `position`. */
function rowText(html: string, position: string) {
  const start = html.indexOf(`id="activity-${position}"`);
  assert.ok(start >= 0, `row ${position}`);
  return text(html.slice(html.indexOf(">", start) + 1, html.indexOf("</tr>", start)));
}

test("every completed launch event has its own kind and source; the settlement is never a user buy", () => {
  const html = render();
  const rows: [string, RegExp][] = [
    ["325874009:1:2:1", /Opening round .* Launch/],
    ["325874009:1:3:0", /Pre-share buy .* Before launch was shared/],
    ["325880000:0:1:0", /Opening-round join .* Opening round/],
    ["325910100:0:1:0", /Settlement: pot buy .* Opening-round settlement/],
    ["325910100:0:1:1", /Live .* Launch/],
    ["325910100:0:2:0", /Settlement: round closed .* Opening-round settlement/],
    ["325910200:0:0:0", /Opening-round delivery .* Opening round/],
    ["325990000:2:0:0", /Sell .* Bonding curve/],
    ["325990000:3:0:0", /Buy .* Bonding curve/],
    ["326100000:2:3:0", /Migration allocation .* Paid to 0xd1d1…d1d1/],
    ["326100000:2:5:0", /Graduation .* Graduation/],
    ["326100000:2:5:1", /Migrated .* Launch/],
    ["326150000:0:1:0", /Creator fees claimed .* Bonding curve's creator fees/],
    ["326150000:1:1:0", /Protocol fees claimed .* Paid to the treasury 0x7e7e…7e7e/],
    ["326274000:1:1:0", /Venue buy .* Bluefin/],
    ["326254000:0:1:0", /Venue sell .* Bluefin/],
  ];
  for (const [position, pattern] of rows) assert.match(rowText(html, position), pattern, position);
  assert.doesNotMatch(rowText(html, "325910100:0:1:0"), /\bBuy\b/);
});

test("a row shows its address, time, exact and display amounts, and an explorer link", () => {
  const html = render();
  const buy = rowText(html, "325990000:3:0:0");
  assert.match(buy, /Buy 24 Sept ’26/);
  assert.match(html, new RegExp(`Copy full address: 0x${"33".repeat(32)}`));
  assert.match(html, /aria-label="Link to event: 24 Sept ’26, 2026-09-24 00:59:59(?:\.\d{3})? UTC"/);
  assert.doesNotMatch(buy, /325990000:3:0:0|Checkpoint/);
  assert.equal(cells(html, "325990000:3:0:0").Amounts, "In 0.3 SUI Out 117,000 FROGGY");
  assert.equal(cells(html, "325990000:2:0:0").Amounts, "In 117,000 FROGGY Out 0.3 SUI");
  assert.match(html, /<dt data-direction="in">In<\/dt>/);
  assert.match(html, /<dt data-direction="out">Out<\/dt>/);
  assert.match(html, /<img [^>]*src="\/blast-ui\/dex\/bluefin\.svg"/);
  assert.match(html, /<dt class="sr-only">Payment<\/dt>/);
  assert.match(html, /<dt class="sr-only">Tokens<\/dt>/);
  assert.match(html, /<dt>Refund<\/dt>/);
  assert.match(html, /<image [^>]*href="\/blast-ui\/coins\/sui\.svg"/);
  assert.match(html, /data-coin-mark=""[^>]*><svg aria-hidden="true" data-generated=""/);
  const digest = fixtureDigest(325_990_000, 3);
  assert.match(html, /<a aria-label="View transaction"[^>]*><svg aria-hidden="true"/);
  assert.ok(html.includes(`href="http://127.0.0.1:9001/tx/${digest}"`), "the configured explorer's page");
  // No actor is guessed where the event names none, and every amount of the kind is listed.
  const settled = rowText(html, "325910100:0:2:0");
  assert.equal(cells(html, "325910100:0:2:0").Address, "Unavailable");
  assert.match(settled, /Pot 2\.5 SUI Tokens 830,000 FROGGY Refund 0 SUI/);
  assert.deepEqual(
    [cells(html, "326100000:2:5:1").Address, cells(html, "326100000:2:5:1").Amounts],
    ["Unavailable", "None"],
  );
  // A curve trade's actor is its signer's address, shown short and in full for assistive technology.
  assert.equal(cells(html, "325990000:3:0:0").Address, "0x3333…3333");
  // Without a configured explorer the digest stays, unlinked.
  const bare = render({ explorer: null });
  assert.ok(!bare.includes("/tx/"));
  assert.ok(bare.includes(digest));
  const missingUnits = render({ units: { ...UNITS, memeDecimals: null, quoteDecimals: null } });
  assert.equal(cells(missingUnits, "325990000:3:0:0").Amounts, "In — Out —");
  assert.match(text(missingUnits), /Net SUI flow —/);
  assert.doesNotMatch(missingUnits, /117000000000|300000000\b|21500000000|Copy full FROGGY amount/);
});

test("a linked coin trade stays marked without exposing intervening reward claims", () => {
  const html = render({ compact: true, anchor: "326274000:1:1:0" });
  assert.match(html, /id="activity-326274000:1:1:0"[^>]*aria-current="true"/);
  assert.ok(html.includes(`id="${COIN_FIXTURE.launchId}-activity-link"`));
  assert.doesNotMatch(html, /activity-326150000:1:1:0|Rewards &amp; history|Link to event|Events, newest first/);
});

test("a link to a page of claims keeps a path to older trades", () => {
  const state = activity("migrated");
  const rows = state.view!.rows.filter(row => row.kind === "creator_fees_claimed");
  assert.ok(rows.length);
  const claims = { ...state, view: { ...state.view!, rows, next: "older" } };
  const words = text(render({ activity: claims, compact: true, anchor: rows[0]!.position }));
  assert.match(words, /Linked trade unavailable.*Latest trades.*Load older trades/);
  assert.doesNotMatch(words, /reward|event|claim/i);
});

test("each row is a durable link; a linked record is marked and the newest activity is one link away", () => {
  const html = render({ anchor: "325910100:0:1:1" });
  assert.ok(html.includes(`href="/coin/${COIN_FIXTURE.launchId}?activity=325910100:0:1:1"`));
  assert.match(html, /<tr[^>]*id="activity-325910100:0:1:1"[^>]*aria-current="true"/);
  assert.match(text(html), /Showing the linked event and earlier activity\. Show the newest activity/);
  assert.ok(html.includes(`href="/coin/${COIN_FIXTURE.launchId}"`));
  assert.doesNotMatch(render(), /aria-current="true"/);
});

test("flow retains the selected window, financial scope, exact figures and structured source", () => {
  const html = render({ window: "1h" });
  const words = sectionText(html, "Flow");
  assert.match(html, /aria-label="Flow, last 1 hour"/);
  assert.match(words, /Net SUI flow \+21\.5 SUI Buyers 3 Sellers 1/);
  assert.match(words, /Bonding curve trades only. Opening-round settlement is excluded/);
  assert.doesNotMatch(words, /Source Network Sui localnet/);
  assert.doesNotMatch(words, /Checkpoint 326,274,009/);
  assert.match(text(render({ window: "6h" })), /Net SUI flow −6\.4 SUI Buyers 6 Sellers 4/);
  const all = render({ window: "all" });
  assert.match(all, /aria-label="Flow, all time"/);
  assert.match(all, /<button[^>]*aria-pressed="true"[^>]*>All time<\/button>/);
  assert.match(html, /<button[^>]*aria-pressed="true"[^>]*>1h<\/button>/);
  assert.match(html, /<button[^>]*aria-pressed="false"[^>]*>24h<\/button>/);
});

test("after migration the venue pool's swaps are rows of the one list, in position order, with no guessed wallet labels", () => {
  const html = render();
  const swap = cells(html, "326274000:1:1:0");
  assert.equal(swap.Where, "Bluefin");
  assert.equal(swap.Address, "0x3232…3232");
  assert.equal(swap.Amounts, "In 1 SUI Out 64,000 FROGGY");
  assert.equal(cells(html, "326254000:0:1:0").Amounts, "In 70,400 FROGGY Out 1.1 SUI");
  // The swaps and the curve's claims interleave by position: the claims sit between two swaps.
  const order = ["326274000:1:1:0", "326154000:0:1:0", "326150000:1:1:0", "326150000:0:1:0", "326134000:0:1:0", "326100000:2:5:1"];
  const at = order.map((position) => html.indexOf(`id="activity-${position}"`));
  assert.ok(at.every((index, place) => index >= 0 && (place === 0 || index > at[place - 1]!)), JSON.stringify(at));
  assert.doesNotMatch(text(html), /whale|top.trader|Venue trades/i);
});

test("a claim and an allocation name who was paid; a protocol claim lists the SUI and the partner's share apart", () => {
  const html = render();
  const protocol = cells(html, "326150000:1:1:0");
  assert.equal(protocol.Address, "Unavailable");
  assert.equal(protocol.Where, "Paid to the treasury 0x7e7e…7e7e");
  assert.ok(html.includes(FIXTURE_TREASURY));
  assert.ok(html.includes(FIXTURE_ALLOCATION_DESTINATION));
  assert.equal(
    protocol.Amounts,
    "Payment 0.052 SUI Tokens 3,600 FROGGY SUI 1.8 SUI " +
      "Partner share 0 FROGGY Partner payment 0 SUI Partner SUI 0 SUI",
  );
  const creator = cells(html, "326150000:0:1:0");
  assert.equal(creator.Address, `${COIN_FIXTURE.creator.slice(0, 6)}…${COIN_FIXTURE.creator.slice(-4)}`);
  assert.equal(cells(html, "326100000:2:3:0").Where, "Paid to 0xd1d1…d1d1");
});

test("an outage keeps the last rows Stale with provenance; without them each section is Unavailable", () => {
  const live = activity("live");
  const failed = afterRefresh(live, { kind: "failed", reason: "unreachable" }, activityKey);
  const words = text(render({ activity: failed, flow: afterFlow(flow(), { kind: "failed", reason: "not_ready" }) }));
  assert.match(words, /Delayed Launch activity may be out of date/);
  assert.match(words, /Delayed Flow may be out of date/);
  assert.doesNotMatch(words, /Checkpoint 326,274,009/);
  const none = text(
    render({
      activity: afterRefresh(initialList<ActivityRow>(), { kind: "failed", reason: "not_ready" }, activityKey),
      flow: afterFlow(INITIAL_FLOW, { kind: "failed", reason: "unreachable" }),
    }),
  );
  assert.match(none, /Unavailable Launch activity couldn’t load/);
  assert.match(none, /Unavailable Flow couldn’t load/);
  assert.match(text(render({ activity: activity("live", 45_000) })), /Launch activity may be out of date/);
});

test("older pages load on request; a failed page keeps the rows and says why", () => {
  const body = classifiedActivityBody("live", {}, NOW);
  const page = parseClassifiedActivityPage(COIN_FIXTURE.launchId, body);
  const first = afterRefresh(
    initialList<ActivityRow>(),
    { kind: "rows", rows: page.activity, next: page.nextCursor, provenance: parseInfraProvenance(body.provenance), lagging: false },
    activityKey,
  );
  assert.match(text(render({ activity: first })), /Load older activity/);
  assert.match(text(render({ activity: first, pending: "more-activity" })), /Loading older activity/);
  const failed = afterMore(first, page.nextCursor!, { kind: "failed", reason: "unreachable" }, activityKey);
  assert.match(text(render({ activity: failed })), /Older activity couldn’t load. Try again\./);
  assert.doesNotMatch(text(render()), /Load older activity/);
});

test("a launch list cut at a link never claims there is no activity: it names the cut and links to the newest", () => {
  const provenance = activity("live").view!.provenance;
  const cut = afterRefresh(initialList<ActivityRow>(), { kind: "rows", rows: [], next: null, provenance, lagging: false }, activityKey);
  const words = text(render({ activity: cut, anchor: "1:0:0:0" }));
  assert.doesNotMatch(words, /No completed launch activity yet/);
  assert.doesNotMatch(words, /the linked record/);
  assert.match(words, /Launch activity No activity found at or before the linked event\. Show the newest activity/);
  assert.ok(render({ activity: cut, anchor: "1:0:0:0" }).includes(`href="/coin/${COIN_FIXTURE.launchId}"`));
  // Without a link, an empty list is the launch's own state.
  assert.match(text(render({ activity: cut })), /No completed launch activity yet/);
});

/** The text of the section headed `heading`. */
function sectionText(html: string, heading: string) {
  const start = html.indexOf(`>${heading}</h3>`);
  assert.ok(start >= 0, heading);
  const end = html.indexOf("<h3", start + 1);
  return text(html.slice(start + 1, end < 0 ? undefined : end));
}

test("a well-formed position no row has is not called the linked record", () => {
  const launchId = COIN_FIXTURE.launchId;
  const body = classifiedActivityBody("migrated", { cursor: activityAnchor(launchId, "325910150:0:0:0").cursor }, NOW);
  const page = parseClassifiedActivityPage(launchId, body);
  const cut = afterRefresh(
    initialList<ActivityRow>(),
    { kind: "rows", rows: page.activity, next: page.nextCursor, provenance: parseInfraProvenance(body.provenance), lagging: false },
    activityKey,
  );
  const html = render({ activity: cut, anchor: "325910150:0:0:0" });
  const words = sectionText(html, "Launch activity");
  assert.doesNotMatch(words, /the linked record/);
  assert.match(words, /Linked event unavailable. Showing earlier activity\. Show the newest activity/);
  assert.doesNotMatch(html, /aria-current="true"/);
});

test("the list's link note is an element a durable link can scroll to, a venue swap's link included", () => {
  const html = render({ anchor: "326274000:1:1:0" });
  assert.match(html, new RegExp(`<p[^>]*id="${COIN_FIXTURE.launchId}-activity-link"[^>]*>Showing the linked event and earlier activity`));
  assert.match(html, /<tr[^>]*id="activity-326274000:1:1:0"[^>]*aria-current="true"/);
});

test("rounded amounts keep their exact value available to inspect", () => {
  const words = sectionText(render(), "Launch activity");
  assert.doesNotMatch(words, /cut to two decimal places\./);
  // Below 1, four significant digits: 393700787401 atoms at 15 decimals is 0.000393700787401.
  const html = render({ units: { ...UNITS, memeDecimals: 15 } });
  assert.equal(cells(html, "325874009:1:3:0").Amounts, "In 1 SUI Out 0.0003937 FROGGY");
  assert.match(html, /Copy full FROGGY amount: 0.000393700787401 FROGGY/);
});

test("while a cut list loads or is Unavailable its note says where it is read from, never what it shows", () => {
  const anchor = "326274000:1:1:0";
  const failed = afterRefresh(initialList<ActivityRow>(), { kind: "failed", reason: "not_ready" }, activityKey);
  for (const activityState of [initialList<ActivityRow>(), failed]) {
    const launch = sectionText(render({ anchor, activity: activityState }), "Launch activity");
    assert.match(launch, /(Loading linked activity|Linked activity couldn’t load)\. Show the newest activity/);
    assert.doesNotMatch(launch, /Showing/);
  }
});

test("trade history only auto-fills until 25 visible trades or the initial read budget", () => {
  const trades = activity("migrated").view!.rows.filter(isActivityTrade);
  function fills(count: number, records: number) {
    const html = renderToStaticMarkup(<WalletTradesProvider deployer={null}>
      <TradeList rows={trades.slice(0, count)} units={UNITS} explorer={EXPLORER}
        next="older" activityCount={records} pageMarker={() => {}} filter={[false, () => {}]} />
    </WalletTradesProvider>);
    assert.match(html, /aria-label="Recent trades"/);
    return html.includes("data-trade-page");
  }
  assert.ok(fills(24, 50));
  assert.ok(!fills(25, 50));
  assert.ok(!fills(24, 200));
});

test("compact trades preserve delayed-data warnings and keep lifecycle records in the ledger", () => {
  const html = render({ compact: true, activity: activity("migrated", 45_000) });
  assert.match(text(html), /Trade updates delayed/);
  assert.match(html, /aria-label="Recent trades"/);
  const preview = html.match(/<ol[^>]*aria-label="Recent trades"[^>]*>(.*?)<\/ol>/s)?.[1] ?? "";
  assert.equal((preview.match(/<li\b/g) ?? []).length, activity("migrated").view!.rows.filter(isActivityTrade).length);
  assert.doesNotMatch(text(html), /Launch activity/);
  assert.doesNotMatch(text(html), /Events Flow|Show more events|Refresh activity/);
  assert.match(text(html), /Side Age Trader Value/);
  assert.doesNotMatch(text(html), /Lifecycle:|Migration allocation|Net SUI flow/);
});

test("the coin renders the recent trades from the server page before hydration", () => {
  const { rows, next, provenance } = activity("migrated").view!;
  const html = renderToStaticMarkup(<WalletTradesProvider deployer={null}>
    <CoinActivity
      compact
      source={{ launchId: COIN_FIXTURE.launchId, expected: null, units: UNITS, explorer: EXPLORER, anchor: null }}
      initialActivity={{ kind: "rows", rows, next, provenance, lagging: false }}
    />
  </WalletTradesProvider>);
  const preview = html.match(/<ol[^>]*aria-label="Recent trades"[^>]*>(.*?)<\/ol>/s)?.[1] ?? "";
  assert.equal((preview.match(/<li\b/g) ?? []).length, activity("migrated").view!.rows.filter(isActivityTrade).length);
  assert.ok(preview.includes(rows[0]!.digest));
  assert.doesNotMatch(html, /Reading trades/);
});

test("after a gap the live edge catches up while older trades wait for the reader", async t => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = createTestQueryClient();
  const panel = document.createElement("div");
  panel.setAttribute("data-activity-panel", "trades");
  document.body.append(panel);
  const root = createRoot(panel);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    panel.remove();
  });
  const state = activity("migrated");
  let shown = 0;
  const renderGap = () => act(async () => root.render(withQueryClient(client, activityElement({
    compact: true, activity: { ...state, newer: state.view }, onShowNewerActivity: () => { shown++; },
  }))));
  panel.scrollTop = 300;
  await renderGap();
  assert.equal(shown, 0);
  const latest = [...panel.querySelectorAll("button")].find(button => button.textContent?.includes("Show latest trades"));
  assert.ok(latest);
  await act(async () => latest.click());
  assert.equal(panel.scrollTop, 0);
  assert.equal(shown, 1);
  await renderGap();
  assert.equal(shown, 2);
});

test("recent trades hide sub-dollar trades until the switch is turned off", async (t) => {
  const state = activity("migrated");
  const [first, second, third, fourth] = state.view!.rows.filter(isActivityTrade);
  const earlier = { ...fourth!, position: "1:0:0:0", timestampMs: fourth!.timestampMs - 1_000 };
  const rows = [
    { ...first!, amounts: { ...first!.amounts, quote: 999_999n } },
    { ...second!, amounts: { ...second!.amounts, quote: 1_000_000n } },
    { ...third!, amounts: { ...third!.amounts, quote: 1_000_001n } },
    { ...fourth!, amounts: { ...fourth!.amounts, quote: 2_000_000n } },
    { ...earlier, amounts: { ...earlier.amounts, quote: 3_000_000n } },
  ];
  const confirmedActivity = { ...state, view: { ...state.view!, rows } };
  const element = activityElement({
    compact: true,
    activity: confirmedActivity,
    confirmedActivity,
    units: { ...UNITS, quoteType: CREATE_QUOTE_TYPE, quoteSymbol: "USDC", quoteDecimals: 6 },
  });
  assert.ok(earlier.actor);
  const earlierProfile = traderProfileKey({ address: earlier.actor, timestampMs: earlier.timestampMs });
  const requests: (readonly TraderProfileRequest[])[] = [];
  const now = Math.max(...rows.map((row) => row.timestampMs));
  t.mock.method(globalThis, "fetch", async (resource: string) => {
    const traders = parseTraderProfilesRequest(new URL(resource, "https://blast.fun"), now);
    assert.ok(traders);
    requests.push(traders);
    return Response.json(Object.fromEntries(traders.map((trader) => {
      const key = traderProfileKey(trader);
      return [key, key === earlierProfile ? { callsign: "alice", avatarUrl: null } : null];
    })));
  });
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = createTestQueryClient();
  const container = document.createElement("div");
  // More trades than fit: every one of them is on the page, so there is nothing more to show.
  container.dataset.activityPanel = "trades";
  Object.defineProperties(container, { clientHeight: { value: 430 }, scrollHeight: { value: 5_000 } });
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, element)));
  await act(async () => settleQueries(client));

  const toggle = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Hide under $1"]')!;
  const times = () => [...container.querySelectorAll('[aria-label="Recent trades"] time')].map((time) => time.getAttribute("datetime"));
  const dates = rows.map((row) => new Date(row.timestampMs).toISOString());
  const checkCounts = (shown: typeof rows) => {
    const buys = shown.filter(row => row.kind === "curve_buy" || row.kind === "venue_buy").length;
    const sells = shown.length - buys;
    assert.deepEqual([...container.querySelectorAll('[aria-label="Trades shown"] span')].map(count => count.textContent),
      [buys === 1 ? "1 buy" : `${buys} buys`, sells === 1 ? "1 sell" : `${sells} sells`]);
  };
  checkCounts(rows.slice(1));
  assert.equal(toggle.getAttribute("aria-checked"), "true");
  assert.deepEqual(times(), dates.slice(1));
  assert.equal([...container.querySelectorAll("button")].some(button => button.textContent === "Show more"), false);
  assert.deepEqual(requests.map((traders) => traders.map((trader) => trader.timestampMs)), [rows.slice(1).map((row) => row.timestampMs)]);
  assert.ok(container.querySelector('[aria-label="Recent trades"] a[href="/@alice"]'));

  const writes = recordClipboardWrites(t);
  for (const [index, name] of [[3, "@alice"], [0, shortAddress(rows[1]!.actor!)]] as const) {
    const item = container.querySelectorAll('ol[aria-label="Recent trades"] li')[index]!;
    const copy = item.querySelector<HTMLButtonElement>(`button[aria-label="${name}. Copy wallet address"]`)!;
    assert.ok(copy);
    await act(async () => copy.click());
    assert.equal(copy.getAttribute("data-copied"), "true");
    assert.equal(item.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded"), "false");
    assert.equal(document.querySelector('[role="dialog"]'), null);
  }
  assert.deepEqual(writes, [earlier.actor, rows[1]!.actor]);
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  assert.deepEqual(times(), dates);
  checkCounts(rows);
  assert.equal(requests.length, 1);
  const receipt = container.querySelector<HTMLButtonElement>('ol li button[aria-expanded]')!;
  await act(async () => receipt.click());
  assert.equal(receipt.getAttribute("aria-expanded"), "true");
  assert.ok(container.querySelector(`a[href$="?activity=${rows[0]!.position}"]`));
  assert.ok(!container.textContent?.includes("Show more"));
  await act(async () => receipt.click());
  assert.deepEqual(times(), dates);
  checkCounts(rows);
  assert.equal(container.querySelector('ol li button[aria-expanded="true"]'), null);
});

test("the last trade the chart names skips only tiny trades, so a 50-cent trade still counts", async (t) => {
  const { rows: all, next, provenance } = activity("migrated").view!;
  const [first, second] = all.filter(isActivityTrade);
  const rows = [{ ...first!, amounts: { ...first!.amounts, quote: 1_000n } }, { ...second!, amounts: { ...second!.amounts, quote: 500_000n } }];
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => root.unmount()); });
  const seen: { latest: ActivityRow | null } = { latest: null };
  function Latest() {
    seen.latest = useLatestActivityTrade();
    return null;
  }
  await act(async () => root.render(<WalletTradesProvider deployer={null}>
    <CoinActivity
      compact
      source={{ launchId: COIN_FIXTURE.launchId, expected: null, units: { ...UNITS, quoteType: CREATE_QUOTE_TYPE, quoteSymbol: "USDC", quoteDecimals: 6 }, explorer: EXPLORER, anchor: null }}
      initialActivity={{ kind: "rows", rows, next, provenance, lagging: false }}
    />
    <Latest />
  </WalletTradesProvider>));
  assert.equal(seen.latest?.position, rows[1]!.position, "a tenth of a cent is dust; fifty cents is a trade, the switch on or off");
});

test("a vault claim preserves the trades and appears only in the full activity ledger", () => {
  const body = classifiedActivityBody("migrated", { limit: 100 }, NOW);
  assert.ok(Array.isArray(body.activity));
  const claim = {
    position: "326274000:2:0:0",
    checkpoint: 326_274_000,
    timestamp_ms: NOW,
    digest: fixtureDigest(326_274_000, 2),
    kind: "owner_balances_claimed",
    source: null,
    actor: COIN_FIXTURE.creator,
    lifecycle: null,
    amounts: { meme: "4200000000", quote: "61000000" },
  };
  const page = parseClassifiedActivityPage(COIN_FIXTURE.launchId, { ...body, activity: [claim, ...body.activity] });
  const state = afterRefresh(initialList<ActivityRow>(), {
    kind: "rows",
    rows: page.activity,
    next: page.nextCursor,
    provenance: parseInfraProvenance(body.provenance),
    lagging: false,
  }, activityKey);

  const compact = render({ compact: true, activity: state });
  const preview = compact.match(/<ol[^>]*aria-label="Recent trades"[^>]*>(.*?)<\/ol>/s)?.[1] ?? "";
  const trades = text(preview);
  assert.match(trades, /Buy/);
  assert.match(trades, /Sell/);
  assert.ok(!preview.includes(claim.digest));
  assert.match(rowText(render({ activity: state }), claim.position), /Vault balances claimed .* Launch vault/);
});

test("recent buys and sells show both amounts in their own units", () => {
  const state = activity("migrated");
  const buy = state.view!.rows.find((row) => row.kind === "venue_buy")!;
  const sell = state.view!.rows.find((row) => row.kind === "curve_sell")!;
  const rows = [
    { ...buy, amounts: { meme: 9_510_000_000_000n, quote: 100_000_000_000n } },
    { ...sell, amounts: { meme: 2_500_000n, quote: 370_000_000n } },
  ];
  const html = render({ compact: true, activity: { ...state, view: { ...state.view!, rows } } });
  assert.match(text(html), /9\.51M FROGGY Paid 100 SUI/);
  assert.match(text(html), /2\.5 FROGGY Received 0\.37 SUI/);
  assert.match(html, /Copy full FROGGY amount: 9,510,000 FROGGY/);
});

test("the trade tape and full history expose the exact fees in their own asset", () => {
  const state = activity("migrated");
  const trade = state.view!.rows.find((row) => row.kind === "venue_buy")!;
  const annotated = { ...trade, fees: { quote: 3_000_000n, meme: 0n } };
  const makeActivity = (row: ActivityRow) => ({ ...state, view: { ...state.view!, rows: [row] } });

  for (const compact of [false, true]) {
    const html = render({ compact, activity: makeActivity(annotated) });
    assert.match(html, /Copy full SUI amount: [\d,.]+ SUI\. Trade fee · 0\.003 SUI/);
    assert.match(html, /Copy full FROGGY amount: [\d,.]+ FROGGY\. Trade fee · 0 FROGGY/);
    assert.doesNotMatch(render({ compact, activity: makeActivity(trade) }), /Trade fee/);
  }
});

test("trade rows lead with a short age that ticks and keeps the exact time", async (t) => {
  const state = activity("migrated");
  const trades = state.view!.rows.filter(isActivityTrade);
  const dates = [
    new Date(2026, 0, 1, 23, 59, 53),
    new Date(2026, 0, 1, 23, 59, 0),
    new Date(2026, 0, 1, 17, 59, 59),
  ];
  const rows = dates.map((date, index) => ({ ...trades[index]!, timestampMs: date.getTime() }));
  const element = activityElement({ compact: true, activity: { ...state, view: { ...state.view!, rows } } });
  const html = renderToString(element);
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { hydrateRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: new Date(2026, 0, 1, 23, 59, 59) });
  const errors: unknown[] = [];
  const root = await act(async () => hydrateRoot(container, element, { onRecoverableError: (error) => errors.push(error) }));
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const labels = () => [...container.querySelectorAll('[aria-label="Recent trades"] time')].map((time) => time.textContent);

  assert.deepEqual(errors, []);
  assert.deepEqual(labels(), ["6s", "59s", "6h"]);
  const first = container.querySelector('[aria-label="Recent trades"] li')?.firstElementChild;
  assert.ok(first instanceof window.HTMLElement);
  assert.match(first.textContent ?? "", /^(Buy|Sell)/);
  const transaction = first.parentElement?.querySelector(':scope > a[aria-label="View transaction"][target="_blank"]');
  assert.ok(transaction);
  assert.ok(!first.contains(transaction));
  assert.doesNotMatch(first.textContent ?? "", /FROGGY|Paid|Received|Price/);
  const receipt = document.getElementById(first.getAttribute("aria-controls")!);
  assert.equal(receipt?.getAttribute("aria-hidden"), "true");
  assert.ok(receipt?.hasAttribute("inert"));
  await act(async () => first.click());
  assert.equal(receipt?.getAttribute("aria-hidden"), "false");
  assert.equal(receipt?.hasAttribute("inert"), false);
  assert.equal(receipt?.querySelector("time"), null);
  assert.doesNotMatch(receipt?.textContent ?? "", /Trade time|View trade|ago/);
  assert.equal(receipt?.querySelectorAll("dt").length, 3);
  // The row already links to the trade; the one link here is the way to the trader where a phone's row drops the face.
  assert.deepEqual([...receipt!.querySelectorAll("a")].map((link) => link.textContent), ["Profile"]);
  assert.ok(transaction.isConnected);
  assert.equal(first.getAttribute("aria-expanded"), "true");
  await act(async () => first.click());
  assert.equal(receipt?.getAttribute("aria-hidden"), "true");
  assert.ok(receipt?.hasAttribute("inert"));
  assert.ok(first.parentElement?.querySelector('time[aria-label="Trade time, 6 seconds ago"]'));
  assert.deepEqual(
    [...container.querySelectorAll('[aria-label="Recent trades"] time')].map((time) => time.getAttribute("datetime")),
    dates.map((date) => date.toISOString()),
  );

  await act(async () => { t.mock.timers.tick(1_000); });
  assert.deepEqual(labels(), ["7s", "1m", "6h"]);
  // Away from the tab for 36 hours, then back: the ages are right at once.
  let visibility = "hidden";
  Object.defineProperty(document, "visibilityState", { get: () => visibility, configurable: true });
  t.after(() => { delete (document as { visibilityState?: string }).visibilityState; });
  await act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); });
  await act(async () => {
    t.mock.timers.setTime(new Date(2026, 0, 3, 12).getTime());
    visibility = "visible";
    document.dispatchEvent(new window.Event("visibilitychange"));
  });
  assert.deepEqual(labels(), ["1d", "1d", "1d"]);
});

test("durable links preserve the requested record without reviving Flow or permanent refresh", () => {
  const html = render({ compact: true, anchor: "325874009:1:3:0" });
  assert.doesNotMatch(text(html), /Flow|Refresh activity/);
  assert.match(html, /id="activity-325874009:1:3:0"/);
  assert.match(text(html), /Latest trades/);
});

test("recent trades show only a matched curve sell’s return, including two fills by one unnamed wallet at the same time", async (t) => {
  const state = activity("live");
  const sell = state.view!.rows.find((item) => item.kind === "curve_sell")!;
  const rows = [
    { ...sell, position: "15:0:4:0", amounts: { quote: 300n, meme: 1n } },
    { ...sell, position: "15:0:3:0", amounts: { quote: 70n, meme: 1n } },
    { ...sell, position: "15:0:2:0", kind: "venue_sell" as const },
    { ...sell, position: "15:0:1:0", kind: "curve_buy" as const },
  ];
  const shown = { ...state, view: { ...state.view!, rows } };
  const requests: (readonly TraderProfileRequest[])[] = [];
  t.mock.method(globalThis, "fetch", async (resource: string) => {
    const traders = parseTraderProfilesRequest(new URL(resource, "https://blast.fun"), sell.timestampMs);
    assert.ok(traders);
    requests.push(traders);
    return Response.json({
      profiles: { [`${sell.actor}:${sell.timestampMs}`]: null },
      sellReturns: {
        "15:0:4:0": { costAtoms: "100", proceedsAtoms: "300" },
        "15:0:3:0": { costAtoms: "100", proceedsAtoms: "70" },
      },
    });
  });
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const { CoinTradingActivity } = await import("#web/components/social/bonding/CoinPageParts.tsx");
  function ChartReturns() {
    return <output>{Object.keys(useWalletSellReturns()).length}</output>;
  }
  const show = async (activity: ListState<ActivityRow>, confirmedActivity = activity) => {
    const view = activityView({ compact: true, activity, confirmedActivity });
    await act(async () => root.render(withQueryClient(client,
      <WalletTradesProvider deployer={null}>
        <ChartReturns />
        <CoinTradingActivity coin defaultTab="holders" holders="Holders" trades={view} />
      </WalletTradesProvider>)));
  };
  await show(shown);
  await act(async () => settleQueries(client));
  assert.deepEqual(requests.map((batch) => batch.flatMap((item) => item.position ?? [])), [["15:0:4:0", "15:0:3:0"]]);
  const tab = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.textContent === name)!;
  assert.equal(container.querySelector("output")?.textContent, "2", "sell returns reach the chart before Trades opens");
  assert.equal(container.querySelector('[aria-label="Recent trades"]'), null);
  await act(async () => tab("Trades").click());
  const list = container.querySelector('[aria-label="Recent trades"]');
  assert.ok(list);
  await act(async () => tab("Holders").click());
  await act(async () => tab("Trades").click());
  assert.equal(container.querySelector('[aria-label="Recent trades"]'), list, "keep the list on subsequent visits");
  const badges = () => [...container.querySelectorAll('[aria-label="Recent trades"] [data-result]')].map((item) => item.textContent);
  assert.deepEqual(badges(), ["Return on tokens sold 3×", "Return on tokens sold −30%"]);
  const mismatched = { ...shown, view: { ...shown.view, rows: [{ ...rows[0]!, amounts: { quote: 200n, meme: 1n } }] } };
  await show(mismatched);
  assert.deepEqual(badges(), [], "an amount mismatch hides the badge");
  await show(shown, { ...shown, latest: { kind: "failed", reason: "unreachable" } });
  assert.deepEqual(badges(), [], "a stale activity page cannot keep a cached return");
});

for (const defaultTab of ["holders", "trades"] as const) test(`Trades put back while the list still loads shows its rows in the panel the server sent, on a page that opens on ${defaultTab}`, async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const { CoinTradingActivity } = await import("#web/components/social/bonding/CoinPageParts.tsx");
  const { document, window } = installTestDom();
  const client = createTestQueryClient();
  const view = activityView({ compact: true, activity: activity("live") });
  const visit = { current: null };
  // The list's code can still be on its way when the tabs wake up and put Trades back.
  let arrive = () => {};
  let code: Promise<void> | null = null;
  const List = () => { if (code) use(code); return view; };
  const page = () => withQueryClient(client,
    <CoinTradingActivity coin defaultTab={defaultTab} visitKey="coin-activity:reload" visit={visit} holders="Holders" trades={<List />} />);
  const host = document.createElement("div");
  host.innerHTML = renderToString(page());
  assert.equal(host.querySelector('[aria-label="Recent trades"]') !== null, defaultTab === "trades");
  document.body.append(host);
  window.history.replaceState({ blastListContent: { "coin-activity:reload": "trades" } }, "");
  const { act } = await import("react");
  const { hydrateRoot } = await import("react-dom/client");
  const panel = host.querySelector('[data-activity-panel="trades"]');
  code = new Promise((resolve) => { arrive = resolve; });
  const wrong: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(host, page(), { onRecoverableError: (error) => wrong.push(error) }); });
  assert.equal(panel!.hasAttribute("hidden"), false, "the tab is back first");
  await act(async () => arrive());
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    window.history.replaceState(null, "");
  });
  assert.deepEqual(wrong, []);
  assert.equal(host.querySelector('[data-activity-panel="trades"]'), panel);
  assert.equal(panel!.hasAttribute("hidden"), false);
  assert.ok(panel!.querySelector('[aria-label="Recent trades"] li'));
});

for (const { kind, title, older, fresh, minuteOld } of [
  { kind: "curve_buy", title: "a trade far down the list names its trader too, from the answers the chart reads", older: ["15:0:1:0", "14:0:1:0"], fresh: ["30:0:1:0"], minuteOld: ["30:0:1:0"] },
  { kind: "venue_buy", title: "a pool's swaps, which no two tabs can share, are read together, and only once they are a minute old", older: [2], fresh: [], minuteOld: [1] },
] as const) test(title, async (t) => {
  const state = activity("live");
  const buy = { ...state.view!.rows.find((item) => item.kind === "curve_buy")!, kind };
  // The dev bought sixth from the top. The chart said @dev, the list "Wallet ending …": it asked about the newest four only.
  const actorOf = (index: number) => `0x${String(index).repeat(64)}`;
  const rows = [1, 2, 3, 4, 5, 6, 7].map((index) => ({ ...buy, position: `${20 - index}:0:1:0`, actor: actorOf(index), timestampMs: buy.timestampMs - index }));
  const dev = rows[5]!, below = rows[6]!;
  const shown = { ...state, view: { ...state.view!, rows } };
  // The name reads this page sent: a shared one says how many wallets it named, a trade's own says which trade.
  const requests: (number | string)[] = [];
  const named = (address: string | null) => address === dev.actor ? { callsign: "dev", avatarUrl: null } : null;
  t.mock.method(globalThis, "fetch", async (resource: string) => {
    const url = new URL(resource, "https://blast.fun");
    const position = parseTradeTraderRequest(url);
    if (position) {
      requests.push(position);
      return Response.json(named(rows.find((row) => row.position === position)!.actor));
    }
    const traders = parseTraderProfilesRequest(url, Date.now())!;
    requests.push(traders.length);
    return Response.json(Object.fromEntries(traders.map((trader) => [traderProfileKey(trader), named(trader.address)])));
  });
  const { document } = installTestDom();
  // Every row is on screen but the last.
  class Screen extends IntersectionObserver {
    readonly report: IntersectionObserverCallback;
    constructor(report: IntersectionObserverCallback) { super(report); this.report = report; }
    override observe(target: Element) {
      const isIntersecting = target.getAttribute("data-stat") !== below.position;
      queueMicrotask(() => this.report([{ target, isIntersecting } as IntersectionObserverEntry], this));
    }
  }
  t.mock.property(globalThis, "IntersectionObserver", Screen);
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const show = (activity: ListState<ActivityRow>) => act(async () => {
    root.render(withQueryClient(client, activityElement({ compact: true, activity, confirmedActivity: activity })));
  });
  const names = () => [...container.querySelectorAll('[aria-label="Recent trades"] > li')].map((row) => row.querySelector(".sr")?.textContent);
  await show(shown);
  await waitFor(() => names()[5] === "@dev", "the dev's name");
  assert.deepEqual(requests, [4, ...older], "one read for the newest, then the rest on screen");
  assert.equal(names()[4], `Wallet ending ${actorOf(5).slice(-4)}`, "a wallet nobody is named by keeps its address");
  const seen = rememberProfiles(new Map(), client.getQueryCache().findAll({ queryKey: ["trader-profiles"] }).map((query) => query.state.data));
  assert.equal(profileAt(seen, dev.actor, dev.timestampMs)?.callsign, "dev", "the chart reads the same answer");
  await show({ ...shown, view: { ...shown.view, rows: [{ ...buy, position: "21:0:1:0" }, ...rows] } });
  await act(async () => settleQueries(client));
  assert.deepEqual(requests, [4, ...older], "a new trade pushes the others down without a new read");
  assert.equal(names()[6], "@dev");

  // Five trades at once: the first of them is below the newest four before a shared read names it.
  const now = Date.now();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  requests.length = 0;
  const burst = [4, 3, 2, 1, 0].map((index) => ({ ...buy, position: `${30 + index}:0:1:0`, actor: actorOf(8), timestampMs: now }));
  const pass = async (ms: number) => act(async () => { t.mock.timers.tick(ms); await new Promise(setImmediate); });
  await show({ ...shown, view: { ...shown.view, rows: [...burst, ...rows] } });
  await pass(1_000);
  await pass(58_000);
  assert.deepEqual(requests, fresh);
  await pass(1_000);
  await pass(4_000);
  assert.deepEqual(requests, minuteOld);
});

test("recent trades link only named event-time profiles and retain wallet identities", () => {
  const state = activity("migrated");
  const row = state.view!.rows.find((row) => row.actor && (row.kind === "venue_buy" || row.kind === "curve_buy"))!;
  const other = { ...row, timestampMs: row.timestampMs - 1, position: "1:1:1:0" };
  const rows = [row, other];
  const confirmedActivity = { ...state, view: { ...state.view!, rows } };
  const client = createTestQueryClient();
  client.setQueryData(["trader-profiles", COIN_FIXTURE.launchId, true], { profiles: { [`${row.actor}:${row.timestampMs}`]: { callsign: "alice", avatarUrl: "https://example.com/avatar.png" } }, sellReturns: {} });
  const html = renderToStaticMarkup(withQueryClient(client, activityElement({ compact: true, activity: confirmedActivity, confirmedActivity })));
  client.clear();
  assert.match(html, /href="\/@alice"/);
  assert.match(html, /View @alice/);
  // The same wallet at a time with no profile opens on the viewer's explorer (Suiscan by default).
  assert.equal((html.match(/aria-label="Wallet trader"/g) ?? []).length, 0);
  assert.equal(html.split(`href="${explorerAccountUrl("suiscan", row.actor!)}"`).length - 1, 1);
  assert.match(html, new RegExp(`aria-label="View wallet ${shortAddress(row.actor!)} on Suiscan"`));
  // Only the named trade leads to a profile: from the face, and from the opened trade for a phone, which has no face.
  assert.equal((html.match(/href="\/@/g) ?? []).length, 2);
  // The prefix can hide on narrow screens. Adjacent spans still form one address.
  assert.ok(JSDOM.fragment(html).textContent?.includes(shortAddress(row.actor!)));
});

test("the trade address explains every matching wallet icon on buys and sells", () => {
  const state = activity("migrated");
  const row = state.view!.rows.find((item) => item.kind === "venue_sell")!;
  const tagged = { ...row, labels: ["whale", "sniper"] as const };
  const history = { ...state, view: { ...state.view!, rows: [tagged, { ...row, kind: "venue_buy" as const, position: "1:0:0:0" }] } };
  for (const compact of [true, false]) {
    const html = render({ compact, activity: history }, row.actor);
    assert.match(html, /Dev\. This wallet owns the coin’s creator fees now\./);
    assert.match(html, /Whale\. A trade met Blast’s large-trade size/);
    assert.match(html, /Sniper\. This wallet’s first buy came soon after public trading opened/);
    assert.match(html, /data-wallet-label="deployer".*data-wallet-label="whale".*data-wallet-label="sniper"/);
    if (compact) {
      const doc = new JSDOM(html).window.document;
      const corner = doc.querySelector(".tradeIdentity .faceTag .corner");
      assert.deepEqual([...corner!.querySelectorAll("[data-wallet-label]")].map(node => node.getAttribute("data-wallet-label")), ["deployer", "whale", "sniper"]);
      assert.equal(doc.querySelector(".tradeIdentity .tagWords")?.textContent, "Dev +2");
    }
    const unknown = render({ compact, activity: history });
    assert.doesNotMatch(unknown, /Dev\.|data-wallet-label="deployer"/);
    assert.match(unknown, /data-wallet-label="whale".*data-wallet-label="sniper"/);
  }
});

test("with blast-infra's reasons, a trade's tag gives its figure and the cutoff it met", () => {
  const state = activity("migrated");
  const row = state.view!.rows.find((item) => item.kind === "venue_sell")!;
  const tagged = {
    ...row,
    labels: ["whale"] as const,
    labelReasons: { whale: [{ rule: "trade_usd" as const, value: "12400.5", cutoff: "10000" }] },
  };
  const html = render({ compact: true, activity: { ...state, view: { ...state.view!, rows: [tagged] } } });
  assert.match(html, /Whale\. Trade of \$12,401 · whale size \$10,000/);
  assert.doesNotMatch(html, /large-trade size/);
});

test("a trade paid in another stable shows its dollars and market cap, and one paid in SUI claims neither", () => {
  const state = activity("migrated");
  const buy = state.view!.rows.find(row => row.kind === "venue_buy")!;
  const rows = [{ ...buy, volumeUsd: undefined, amounts: { meme: 2_000_000n, quote: 4_000_000n } }];
  const shown = (quoteType: string, quoteSymbol: string) => text(renderToStaticMarkup(
    <ChartMarketCapSupply value={{ atoms: 12_500_000_000n, decimals: 6 }}>{activityElement({ compact: true,
      units: { ...UNITS, quoteType, quoteSymbol, quoteDecimals: 6 }, activity: { ...state, view: { ...state.view!, rows } } })}</ChartMarketCapSupply>));
  assert.match(shown(listedType("BUCK"), "BUCK"), /\$4(?:\.00)?.*Paid 4 BUCK Market cap \$25K/);
  assert.match(shown(CREATE_SUI_QUOTE_TYPE, "SUI"), /4 SUI — .*Paid 4 SUI Market cap —/);
});

// This fails if a coin with no known supply (SUI) keeps an MC column of dashes, or the column's name and the rows disagree.
test("a coin with no market cap shows each trade's price, and one still being read keeps the market cap column", () => {
  const state = activity("migrated");
  const buy = state.view!.rows.find(row => row.kind === "venue_buy")!;
  const rows = [{ ...buy, amounts: { meme: 2_000_000n, quote: 4_000_000n } }];
  const shown = (supply: { atoms: bigint; decimals: number } | null | undefined) => text(renderToStaticMarkup(
    <ChartMarketCapSupply value={supply}>{activityElement({ compact: true, units: { ...UNITS, quoteType: CREATE_QUOTE_TYPE, quoteSymbol: "USDC", quoteDecimals: 6 },
      activity: { ...state, view: { ...state.view!, rows } } })}</ChartMarketCapSupply>));
  for (const none of [null, { atoms: 0n, decimals: 6 }]) {
    assert.match(shown(none), /Side Age Trader Value Price/);
    assert.match(shown(none), /at \$2 \$2 price .*Paid 4 USDC Price \$2/);
    assert.doesNotMatch(shown(none), /MC|[Mm]arket cap/);
  }
  assert.match(shown(undefined), /Value MC .*Market cap —/);
});

test("trade columns use exact USDC fills and keep events separate", () => {
  const state = activity("migrated");
  const buy = state.view!.rows.find(row => row.kind === "venue_buy")!;
  const rows = [{ ...buy, amounts: { meme: 2_000_000n, quote: 4_000_000n } }];
  const trades = activityElement({ compact: true, units: { ...UNITS, quoteType: CREATE_QUOTE_TYPE, quoteSymbol: "USDC", quoteDecimals: 6 },
    activity: { ...state, view: { ...state.view!, rows } } });
  const output = text(renderToStaticMarkup(<ChartMarketCapSupply value={{ atoms: 12_500_000_000n, decimals: 6 }}>{trades}</ChartMarketCapSupply>));
  assert.doesNotMatch(output, /Events Flow/);
  assert.match(output, /Side Age Trader Value MC/);
  assert.match(output, /1 buy 0 sells/);
  assert.match(output, /\$4(?:\.00)? at \$25K MC \$25K .*Bought 2 FROGGY Paid 4 USDC Market cap \$25K/);
  assert.doesNotMatch(output, /Launch activity/);
});


test("reading a paged tape keeps the same ordered swaps when 30 new trades arrive", async t => {
  const { document, window } = installTestDom();
  const { act, useState } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { CompactTradeList, useTradeVisibility } = await import("./CompactTradeList.tsx");
  const panel = document.createElement("div");
  panel.setAttribute("data-activity-panel", "trades");
  document.body.append(panel);
  const root = createRoot(panel);
  t.after(async () => {
    await act(async () => root.unmount());
    panel.remove();
  });
  const cursors = (n: number) => Array.from({ length: n }, (_, i) => "28:" + (n - i) + ":0:0");
  function Tape({ count }: { count: number }) {
    const rows = cursors(count).map(position => ({ position }));
    const visibility = useTradeVisibility(rows, undefined, () => false, useState(true));
    return <CompactTradeList visibility={visibility} marketSide={() => "buy"} page={{ limit: 25, footer: () => null }}>
      {row => <li key={row.position}>{row.position}</li>}
    </CompactTradeList>;
  }
  await act(async () => root.render(<Tape count={50} />));
  panel.scrollTop = 300;
  await act(async () => { panel.dispatchEvent(new window.Event("scroll")); });
  await act(async () => root.render(<Tape count={80} />));
  const shown = () => [...panel.querySelectorAll("li")].map(node => node.textContent);
  assert.deepEqual(shown(), cursors(50).slice(0, 25));
  const latest = [...panel.querySelectorAll("button")].find(button => button.textContent?.includes("30 new trades"));
  assert.ok(latest);
  await act(async () => latest.click());
  assert.deepEqual(shown(), cursors(80).slice(0, 25));
});
