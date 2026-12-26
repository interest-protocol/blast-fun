import assert from "node:assert/strict";
import test from "node:test";

import { useQuery } from "@tanstack/react-query";
import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { APP_HOME_DEFAULT_PREFS, type AppHomePrefs } from "./app-home-model";
import { SHOW_MORE } from "./desktop/desktop-home-model";
import { SEED_REPLAY_MS, homeSeedState, trendingReadOptions } from "./home-seeds";
import { trendingQuery } from "./phone-home-model";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useHomeSeeds } = await import("./use-home-seeds");

test("without a seed, width resolution drops older hidden Trending rows once and never reads them", async () => {
  const renderedAt = Date.now();
  const client = createTestQueryClient({ queries: { gcTime: 120_000 } });
  const prefs: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, tab: "trending" };
  const page = { coins: [], total: 0, pages: 1 } as unknown as HomeCoinsPage;
  const phoneLimit = HOME_PAGE_DEFAULT;
  const desktopLimit = SHOW_MORE.trending.first;
  const options = (limit: number, visible: boolean) => trendingReadOptions(trendingQuery(prefs.trendingWindow, prefs.sort, limit), visible);
  for (const limit of [phoneLimit, desktopLimit]) {
    client.setQueryData(options(limit, false).queryKey, page, { updatedAt: renderedAt - SEED_REPLAY_MS - 1_000 });
  }
  const reads: number[] = [];
  function Trending({ limit, visible }: { limit: number; visible: boolean }) {
    useQuery({ ...options(limit, visible), queryFn: async () => { reads.push(limit); return page; } });
    return null;
  }
  function Screen({ desktop }: { desktop: boolean }) {
    const ready = useHomeSeeds(null, renderedAt, prefs, desktop);
    return <>
      {!desktop && <Trending limit={phoneLimit} visible={false} />}
      <Trending limit={desktopLimit} visible={ready && desktop} />
    </>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const show = async (desktop: boolean) => {
    await act(async () => root.render(withQueryClient(client, <Screen desktop={desktop} />)));
    await act(async () => settleQueries(client));
  };
  try {
    await show(false);
    assert.deepEqual(reads, [], "CSS selects the first paint before either tree fetches");
    assert.equal(client.getQueryData(options(phoneLimit, false).queryKey), page, "the cold render keeps the server's first paint");
    await show(true);
    assert.deepEqual(reads, [desktopLimit], "the visible tree reads exactly once");
    assert.equal(client.getQueryState(options(phoneLimit, false).queryKey), undefined, "width resolution drops the now-unobserved phone key");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  }
});

for (const cached of ["old", "failed"] as const) {
  test(`a fresh seed over ${cached} Trending cache avoids an extra browser request`, async () => {
    const renderedAt = Date.now();
    const client = createTestQueryClient({ queries: { gcTime: 120_000 } });
    const prefs: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, tab: "trending" };
    const query = trendingQuery(prefs.trendingWindow, prefs.sort, SHOW_MORE.trending.first);
    const page = { coins: [], total: 0, pages: 1 } as unknown as HomeCoinsPage;
    const fresh = { ...page, total: 1 };
    const seeds = homeSeedState({ trending: { query, page: fresh }, posts: null }, renderedAt);
    const queryKey = trendingReadOptions(query, false).queryKey;
    if (cached === "old") {
      client.setQueryData(queryKey, page, { updatedAt: renderedAt - SEED_REPLAY_MS - 1_000 });
    } else {
      await assert.rejects(client.fetchQuery({ queryKey, queryFn: async () => { throw Error("offline"); } }));
    }
    let browserReads = 0;
    function Trending({ ready }: { ready: boolean }) {
      useQuery({ ...trendingReadOptions(query, ready), queryFn: async () => { browserReads += 1; return page; } });
      return null;
    }
    function Screen() {
      const ready = useHomeSeeds(seeds, renderedAt, prefs, true);
      return <Trending ready={ready} />;
    }
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(withQueryClient(client, <Screen />)));
      await act(async () => settleQueries(client));
      assert.equal(browserReads, 0, "use the fresh seed before enabling the observer");
      assert.deepEqual(client.getQueryData(queryKey), fresh);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      client.clear();
    }
  });
}
