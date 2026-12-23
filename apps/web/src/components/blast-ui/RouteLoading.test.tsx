import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { PathnameContext, PathParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { SocialViewerProvider } from "../social/SignInGate";
import { WatchlistCardView } from "../social/watchlist/WatchlistCard";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { fixtureDetail, fixtureId } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { SaleLoading, SaleSkeleton } from "#web/components/presale-pages/SaleLoading.tsx";
import { HomeRailLoading } from "#web/components/social/happening/HomeRailLoading.tsx";
import WalletLoading from "#web/app/(app)/(social)/wallet/[address]/loading.tsx";
import { ProfileLoading } from "#web/app/(app)/(social)/crew/_profile/ProfileLoading.tsx";
import { FeedSkeleton } from "#web/components/social/FeedSkeleton.tsx";
import { PostLoading } from "#web/components/social/post/PostLoading.tsx";
import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";
import { coinFrame, warmCoinPage } from "../social/bonding/coin-frame-code.ts";
import { RouteFeedback, useRouteFeedback } from "./RouteFeedback.tsx";
import { TelegramPanel } from "./TelegramPanel.tsx";

test("Telegram reserves the account details and action without offering a connection during a read", () => {
  const pending = JSDOM.fragment(renderToStaticMarkup(<TelegramPanel step="loading" />));
  assert.equal(pending.querySelector("h1")?.textContent, "Blast on Telegram");
  assert.ok(pending.querySelector('[aria-busy="true"][aria-label="Checking your account"]'));
  assert.equal(pending.querySelector("button, a"), null);
});

test("the pending wallet reserves its trading record and trades without account actions or follower counts", () => {
  const html = renderToStaticMarkup(<WalletLoading />);
  const page = JSDOM.fragment(html);
  assert.equal(page.querySelector('[aria-label="PnL range"] [aria-checked="true"]')?.textContent, "1M");
  assert.equal(page.querySelector('[role="tab"][aria-selected="true"]')?.textContent, "Trades");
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
    // The thesis is not known yet, so nothing asks you to write one.
    "Edit", "Share", "Preview",
    // The card and the list keep their controls while they load, so nothing moves when the figures arrive.
    "PnL card", "1W", "1M", "All", "Open", "Closed",
  ]);
  const phone = 'nav[aria-label="Profile navigation"]';
  assert.deepEqual(labels(own, phone + " a"), ["Profile", "Activity", "Rewards", "Settings"]);
  assert.deepEqual(labels(own, phone + ' [aria-current="location"]'), ["Profile"]);
  assert.equal(own.querySelector("#phone-activity")?.getAttribute("href"), "#history");
  assert.equal(other.querySelector(phone), null);
  // Everyone's page opens on what they hold. Only the owner has Orders, last, so no other tab moves.
  for (const page of [own, other]) {
    const shared = ["Positions", "Trades", "Launches", "Calls"];
    assert.deepEqual(labels(page, '[role="tab"]'), page === own ? [...shared, "Orders"] : shared);
    assert.deepEqual(labels(page, '[role="tab"][aria-selected="true"]'), ["Positions"]);
    assert.ok(page.querySelector('[role="tabpanel"] [aria-label="Loading positions"]'));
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
  for (const listed of [at("kstl"), renderToStaticMarkup(<SaleSkeleton listed />)]) {
    assert.match(listed, /Opening coin/);
    assert.match(listed, /data-recent-coins="tabs"/, "a phone keeps the row above the chart, as on every coin page");
  }
  for (const html of [cold, at("kstl")]) {
    assert.doesNotMatch(html, /Buy allocation|LP locked|Loading presale action/);
  }
  client.setQueryData(queryKeys.presales.detail(fixtureId("mrdn")), fixtureDetail("mrdn"));
  assert.match(at("mrdn"), /Refreshing presale.*Meridian/s);
  client.clear();
});

test("a sale opened from a row keeps that row's coin while it loads: a market once graduated, else the raise", async () => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { document } = installTestDom();
  await act(async () => warmCoinPage());
  await waitFor(() => coinFrame(), "the frame's code");
  const at = async (kind: "graduated" | "bonding") => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const coin = { symbol: "MRDN", name: "Meridian", logo: null, kind };
    const client = createTestQueryClient();
    const show = (pathname: string, page: ReactNode) => act(async () => {
      window.history.replaceState(null, "", pathname);
      root.render(withQueryClient(client,
        <PathnameContext value={pathname}><PathParamsContext value={{ presaleId: fixtureId("mrdn") }}><RouteFeedback>{page}</RouteFeedback></PathParamsContext></PathnameContext>));
    });
    function Row() {
      const open = useRouteFeedback();
      return <><button onClick={() => open?.("/presale/mrdn", coin)}>Open</button><button onClick={() => open?.("/presale/other")}>Other</button></>;
    }
    const press = (index: number) => act(async () => host.querySelectorAll("button")[index]!.click());
    await show("/", <Row />);
    await press(0);
    await show("/presale/mrdn", <><Row /><SaleLoading /></>);
    // The next press must not take this page's coin away while it still loads.
    await press(1);
    const seen = { html: host.innerHTML, text: host.textContent! };
    await act(async () => root.unmount());
    client.clear();
    window.history.replaceState(null, "", "/");
    return seen;
  };
  const graduated = await at("graduated");
  assert.match(graduated.html, /data-coin-page=""/);
  assert.match(graduated.text, /Meridian/);
  assert.doesNotMatch(graduated.html, /data-route-loading="sale"/);
  const raising = await at("bonding");
  assert.match(raising.html, /data-route-loading="sale"/);
  assert.match(raising.html, /data-sale-content/);
  assert.match(raising.html, /aria-label="\$MRDN\. Meridian\. Copy the full name"/);
  assert.match(raising.text, /Meridian\$MRDN/);
});

test("a sale loader without a route parameter remains a neutral pending view", () => {
  const html = renderToStaticMarkup(<PathParamsContext value={null}><SaleLoading /></PathParamsContext>);
  assert.match(html, /data-route-loading="sale"/);
  assert.doesNotMatch(html, /Opening coin|Buy allocation/);
});
