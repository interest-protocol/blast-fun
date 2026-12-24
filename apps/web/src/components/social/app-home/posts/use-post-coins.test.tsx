import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";

import type { FeedItem } from "@blast/core/web/contracts/items.ts";

import { feedItem, fixturePresale } from "../../../../../test/fixtures/social/feed-fixtures.ts";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { BoardCoin } from "./posts-model.ts";

const saleId = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const post = (n: number) => feedItem({ entry_id: `a:${n}:1:0:0`, presale: fixturePresale({ presale_id: saleId(n), coin_type: `0x${n.toString(16)}::c::C`, lifecycle: "migrated" }) });
const posts = (count: number, from = 1) => Array.from({ length: count }, (_, n) => post(from + n));

function answer(ids: readonly string[]) {
  const now = Date.now();
  const totals = { scope: "pool", window: "24h", from_ms: 0, to_ms: now, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null };
  const coins = ids.map((presale_id) => ({
    presale_id, coin_type: `${presale_id}::c::C`, symbol: "C", name: "C", icon_url: null, decimals: 9, lifecycle: "migrated", venue: "cetus", tradable: true,
    opened_ms: null, launched_ms: null, launch_id: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale: null, price_usd: null, price_as_of_ms: null,
    change_24h_bps: null, holders: null, holders_as_of_ms: null, fdv_usd: null, spark: [], activity: { ...totals, preview: [] }, discussion: { posts: 0 },
    rank: { score: 0, why: "No activity" }, top_holders: { holders: [], share_bps: null },
  }));
  return { coins, missing: [], excluded: [], window: "24h", clock_ms: now, as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 } };
}

test("every coin off the board is read, past one read's limit, and a read that fails takes nothing from the others", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryProvider } = await import("#web/lib/query/provider.tsx");
  const { usePostCoins } = await import("./use-post-coins.ts");
  const client = new QueryClient();
  const asked: string[][] = [];
  let down: string | null = null;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const ids = new URL(String(input), "https://blast.fun").searchParams.getAll("presale");
    asked.push(ids);
    return down && ids.includes(down) ? new Response("{}", { status: 400 }) : Response.json(answer(ids));
  });
  const board: ReadonlyMap<string, BoardCoin> = new Map();
  let coins: ReadonlyMap<string, BoardCoin> = board;
  function Reader({ items }: Readonly<{ items: readonly FeedItem[] }>) {
    coins = usePostCoins(board, items);
    return null;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const draw = (items: readonly FeedItem[]) => act(async () => root.render(<QueryProvider client={client}><Reader items={items} /></QueryProvider>));

  await draw(posts(51));
  await waitFor(() => coins.size === 51, "51 coins");
  assert.deepEqual(asked.map((ids) => ids.length).toSorted((x, y) => x - y), [1, 50]);

  // The next page brings a coin whose read fails: it joins the second batch, whose coin keeps what it said.
  down = saleId(52);
  await draw(posts(52));
  await waitFor(() => asked.some((ids) => ids.includes(saleId(52))), "the 52nd coin's read");
  await waitFor(() => client.isFetching() === 0, "the reads to end");
  assert.equal(coins.size, 51);
  await act(async () => root.unmount());
  client.clear();
});
