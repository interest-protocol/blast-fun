import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PathParamsContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { SocialViewerProvider } from "../social/SignInGate";
import { WatchlistCardView } from "../social/watchlist/WatchlistCard";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { fixtureDetail, fixtureId } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { PresalesLoading } from "#web/components/presale-pages/PresalesLoading.tsx";
import { SaleLoading, SaleSkeleton } from "#web/components/presale-pages/SaleLoading.tsx";
import { CoinLoading } from "./blocks/coin/CoinLoading.tsx";
import { HomeRailLoading } from "#web/components/social/happening/HomeRailLoading.tsx";
import WalletLoading from "#web/app/(app)/(social)/wallet/[address]/loading.tsx";
import { ProfileLoading } from "#web/app/(app)/(social)/crew/_profile/ProfileLoading.tsx";
import { FeedSkeleton } from "#web/components/social/FeedSkeleton.tsx";
import { PostLoading } from "#web/components/social/post/PostLoading.tsx";
import { TelegramPanel } from "./TelegramPanel.tsx";

test("Telegram reserves the account details and action without offering a connection during a read", () => {
  const pending = JSDOM.fragment(renderToStaticMarkup(<TelegramPanel step="loading" />));
  assert.equal(pending.querySelector("h1")?.textContent, "Blast on Telegram");
  assert.ok(pending.querySelector('[aria-busy="true"][aria-label="Checking your account"]'));
  assert.equal(pending.querySelector("button, a"), null);
});

test("the pending wallet reserves its trading record and trades without account actions or follower counts", () => {
  const html = renderToStaticMarkup(<WalletLoading />);
  const selected = JSDOM.fragment(html).querySelector('[aria-label="PnL period"] [aria-checked="true"]');
  assert.equal(selected?.textContent, "30D");
  assert.match(html, /Loading wallet PnL/);
  assert.match(html, /Loading trades/);
  assert.match(html, /<article inert="" aria-busy="true"/);
  assert.doesNotMatch(html, /followers|following|retry status|edit profile|0 trades/i);
});

const renderProfile = (viewer: string, callsign: string) =>
  renderToStaticMarkup(
    <PathParamsContext value={{ callsign }}>
      <SocialViewerProvider
        signedIn
        callsign={viewer}
        getAccessToken={async () => null}
      >
        <ProfileLoading />
      </SocialViewerProvider>
    </PathParamsContext>,
  );

test("profile loading preserves the destination's own and other-account headers and actions", () => {
  const own = JSDOM.fragment(renderProfile("kai", "kai"));
  const other = JSDOM.fragment(renderProfile("kai", "mira"));
  for (const [page, callsign] of [[own, "kai"], [other, "mira"]] as const) {
    // The board is the page, loading or not: the name's place is held, and a profile is a rail
    // destination, so there is no back bar (KA-2, 2026-11-14).
    assert.equal(page.querySelector("h1")?.textContent, callsign);
    assert.equal(page.querySelector("[data-back-bar]"), null);
    assert.ok(page.querySelector('[aria-busy="true"][aria-label="Loading profile"]'));
  }

  const labels = (page: DocumentFragment, selector: string) =>
    [...page.querySelectorAll(selector)].map((element) => element.textContent || element.getAttribute("aria-label"));
  // Keep the real destinations in place, but prevent interaction until the session resolves.
  assert.ok(own.querySelector('article[aria-busy="true"][inert]'));
  assert.deepEqual(labels(own, "button:not([role=tab])"), [
    // One Share control: no separate copy-link icon beside it (2026-12-19).
    "View as public", "Share", "Profile actions", "Edit", "Share",
    // The record card keeps its controls while it loads, so nothing shifts when the figures arrive.
    "What this PnL counts", "1W", "1M", "All", "PnL card",
  ]);
  const phone = 'nav[aria-label="Profile navigation"]';
  assert.deepEqual(labels(own, phone + " a"), ["Profile", "Activity", "Rewards", "Settings"]);
  assert.deepEqual(labels(own, phone + ' [aria-current="location"]'), ["Profile"]);
  assert.equal(own.querySelector("#phone-activity")?.getAttribute("href"), "#history");
  assert.equal(other.querySelector(phone), null);
  // Only the owner has Orders. Keep each destination stable as the session resolves.
  for (const [page, active] of [[own, "Positions"], [other, "Trades"]] as const) {
    assert.deepEqual(labels(page, '[role="tab"]'), page === own
      ? ["Positions", "Trades", "Orders", "Cards", "Launches", "Calls"]
      : ["Positions", "Trades", "Cards", "Launches", "Calls"]);
    assert.deepEqual(labels(page, '[role="tab"][aria-selected="true"]'), [active]);
    const pending = active === "Positions" ? "Loading positions" : "Loading sales";
    assert.ok(page.querySelector(`[role="tabpanel"] [aria-label="${pending}"]`));
  }
  const menu = 'nav[aria-label="Account"]';
  assert.deepEqual(labels(own, menu + " a"), ["Profile", "History", "Presales", "Theses", "Claims", "Vesting", "Invites", "Settings"]);
  assert.deepEqual(labels(own, menu + ' [aria-current="page"]'), ["Profile"]);
  assert.deepEqual(labels(own, 'a[href*="follow"]'), ["000 followers", "000 following"]);
  assert.equal(other.querySelector(menu), null);
  // Someone else's: Follow in Edit's place, Share beside it, and none of the owner's doors.
  const theirs = [...labels(other, "button"), ...labels(other, "a")];
  assert.ok(theirs.some((label) => label?.includes("Follow")), theirs.join(", "));
  assert.ok(!theirs.includes("Edit") && !theirs.includes("Settings") && !theirs.includes("Vesting"));
});

test("presales loading follows the destination's calendar and status query", () => {
  const at = (search: string) =>
    renderToStaticMarkup(
      <SearchParamsContext value={new URLSearchParams(search)}>
        <PresalesLoading />
      </SearchParamsContext>,
    );
  const calendar = at("view=calendar");
  assert.doesNotMatch(calendar, /aria-label="Status"/);
  assert.match(calendar, /aria-label="Loading scheduled presales"/);
  const schedule = JSDOM.fragment(calendar);
  assert.ok(schedule.querySelector('.cal-events[aria-busy="true"] > .cal-item[aria-hidden="true"]'));
  assert.equal(schedule.querySelector("a.cal-item"), null);
  const list = JSDOM.fragment(at("layout=list"));
  assert.ok(list.querySelector('.rows2[aria-busy="true"] > .srow2[aria-hidden="true"] .sr-back'));
  assert.equal(list.querySelector(".presale-grid, a.srow2"), null);
  const upcoming = JSDOM.fragment(at("status=upcoming"));
  assert.ok(upcoming.querySelector('.presale-grid[aria-busy="true"] > .presale-tile[aria-hidden="true"] .tile-cover'));
  assert.equal(upcoming.querySelector(".tile-progress, a.tile-link"), null);
  const ended = at("status=ended&sort=best");
  assert.match(ended, /role="tab"[^>]*aria-selected="true"[^>]*>Ended</);
  assert.match(ended, /aria-label="Filters, Best since launch"/);
  const invalid = at("status=invalid&sort=invalid");
  assert.match(invalid, /role="tab"[^>]*aria-selected="true"[^>]*>Live</);
  assert.match(invalid, /aria-label="Filters, Pinned first"/);
});

test("the watchlist uses its row skeleton while loading and shows its empty state only after loading", () => {
  const at = (status: "loading" | "ready") =>
    renderToStaticMarkup(
      <WatchlistCardView items={[]} total={0} status={status} nowMs={0} />,
    );
  assert.equal([...at("loading").matchAll(/class="lrow"/g)].length, 3);
  assert.doesNotMatch(at("loading"), /No followed presales/);
  assert.match(at("ready"), /No followed presales/);
});

test("thesis loading has the real back header and one thesis, with no fabricated balances", () => {
  const html = renderToStaticMarkup(<PostLoading />);
  assert.match(html, /aria-label="Back to Home"/);
  assert.equal([...html.matchAll(/aria-label="Loading thesis"/g)].length, 1);
  assert.doesNotMatch(html, /\$0|Nothing here|No theses/);
});

test("Home's rail skeleton reserves only the trending list", () => {
  const html = renderToStaticMarkup(<HomeRailLoading />);
  assert.match(html, /Loading trending coins/);
  assert.match(html, /aria-busy="true"/);
  assert.equal([...html.matchAll(/class="trendingRow"/g)].length, 5);
  assert.doesNotMatch(html, /Live activity|Fastest filling|data-card=|Gainers/);
});

test("thesis loading draws the thesis row itself: presale news in the feed, a trade on a thesis page", () => {
  const feed = renderToStaticMarkup(<FeedSkeleton />);
  assert.equal([...feed.matchAll(/<article [^>]*class="hp hpp"/g)].length, 3);
  assert.match(feed, /Presale update/);
  assert.doesNotMatch(feed, /Bought amount/);
  assert.match(renderToStaticMarkup(<PostLoading />), /Bought amount/);
});

test("cold visits reserve a neutral header and graduated sales reserve the coin layout", () => {
  const client = createTestQueryClient();
  const at = (sale: string) => renderToStaticMarkup(withQueryClient(client,
    <PathParamsContext value={{ presaleId: fixtureId(sale) }}><SaleLoading /></PathParamsContext>,
  ));
  client.setQueryData(queryKeys.presales.detail(fixtureId("kstl")), fixtureDetail("kstl"));
  const cold = at("mrdn");
  assert.match(cold, /data-route-loading="sale"/);
  assert.doesNotMatch(cold, /Opening coin|data-sale-content/);
  assert.match(renderToStaticMarkup(<CoinLoading />), /data-recent-coins="tabs"/);
  for (const listed of [at("kstl"), renderToStaticMarkup(<SaleSkeleton listed />)]) {
    assert.match(listed, /Opening coin/);
    assert.doesNotMatch(listed, /data-recent-coins/);
  }
  for (const html of [cold, at("kstl")]) {
    assert.doesNotMatch(html, /Buy allocation|LP locked|Loading presale action/);
  }
  client.setQueryData(queryKeys.presales.detail(fixtureId("mrdn")), fixtureDetail("mrdn"));
  assert.match(at("mrdn"), /Refreshing presale.*Meridian/s);
  client.clear();
});

test("a sale loader without a route parameter remains a neutral pending view", () => {
  const html = renderToStaticMarkup(<PathParamsContext value={null}><SaleLoading /></PathParamsContext>);
  assert.match(html, /data-route-loading="sale"/);
  assert.doesNotMatch(html, /Opening coin|Buy allocation/);
});
