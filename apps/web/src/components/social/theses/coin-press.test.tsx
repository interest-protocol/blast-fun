import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import { FIXTURE_NOW, feedItem, fixturePresale } from "../../../../test/fixtures/social/feed-fixtures.ts";
import { THESES_NOW, thesisCard } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { CoinWell } = await import("#web/components/blast-ui/blocks/home/posts/PostParts.tsx");
const { RouteFeedback, useOpeningCoin } = await import("#web/components/blast-ui/RouteFeedback.tsx");
const { homePost } = await import("../app-home/posts/posts-model.ts");
const { PostCard } = await import("../post/PostCard.tsx");
const { TradedThesis } = await import("./TradedThesis.tsx");

const router = {
  basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
  push: async () => true, replace: async () => true, prefetch: async () => {},
  reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
};

function Picture() {
  const coin = useOpeningCoin();
  return <output>{coin && `${coin.symbol}, ${coin.name}`}</output>;
}

/** Presses the first link to a coin or a sale in `card`: the coin its loading picture shows, and whether Back stays in Blast. */
async function press(t: TestContext, card: ReactNode) {
  window.history.replaceState(null, "", "/");
  const client = createTestQueryClient();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); });
  await act(async () => root.render(withQueryClient(client, <RouterContext value={router}><PathnameContext value="/">
    <RouteFeedback><Picture />{card}</RouteFeedback>
  </PathnameContext></RouterContext>)));
  await act(async () => host.querySelector<HTMLAnchorElement>('a[href^="/coin/"], a[href^="/presale/"]')!.click());
  return { picture: host.querySelector("output")!.textContent, backStays: window.history.state?.blastOpening !== undefined };
}

const market = { market: () => { throw new Error("The coin is not read yet"); }, buyCoin() {} };
const migrated = fixturePresale({ lifecycle: "migrated" });
const tradesCard = (presale: typeof migrated) => {
  const post = homePost(feedItem({ presale }), {
    viewerCallsign: null, nowMs: FIXTURE_NOW, open: null, shared: null, fresh: new Set(),
    rocket: () => ({ atRead: false, now: undefined }), live: () => undefined,
  });
  return <CoinWell coin={post!.view.coin!} frame="phone" />;
};

/** On 2026-12-25 a coin pressed in a thesis on Home had no loading picture, and Back before its page came left Blast. */
test("the coin in a thesis opens with its loading picture, and Back returns to the list", async (t) => {
  const thesis = <TradedThesis {...market} card={thesisCard(1, "mika")} coin={undefined} frame="phone" nowMs={THESES_NOW} />;
  assert.deepEqual(await press(t, thesis), { picture: "MANIFEST, Manifest", backStays: true });
});

test("so does the coin of a finished sale, in Latest trades and on a post", async (t) => {
  assert.deepEqual(await press(t, tradesCard(migrated)), { picture: "MRDN, Meridian", backStays: true });
  assert.deepEqual(await press(t, <PostCard item={feedItem({ presale: migrated })} nowMs={FIXTURE_NOW} />), { picture: "MRDN, Meridian", backStays: true });
});

test("a sale that still raises has its own page, not a market's picture", async (t) => {
  assert.deepEqual(await press(t, tradesCard(fixturePresale())), { picture: "", backStays: false });
});
