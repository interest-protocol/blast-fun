import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { priceQuery } = await import("../prices/price-client.ts");
const { LaunchMarketCaps } = await import("./LaunchMarketCaps.tsx");
const { initialLaunchState } = await import("./launch-store.ts");

const BROOK = listedType("BROOK");
const rules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
  creation_fee: "0", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE, BROOK], cetus_tiers: {}, bluefin_options: { status: "ready" as const, min_tick: -443_636, max_tick: 443_636 },
};

/** The market caps on screen while the rate is read, and once it is there or the read has failed. */
async function capsAround(t: TestContext, usd: string | null | "stalled", quote = CREATE_SUI_QUOTE_TYPE, amounts = { virtual_quote: 268, graduation_target: 759 }) {
  const answer = Promise.withResolvers<void>();
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  const realFetch = globalThis.fetch;
  let asked = false;
  globalThis.fetch = async (_input, init) => {
    asked = true;
    init?.signal?.addEventListener("abort", () => answer.reject(new Error("The read took too long.")));
    await answer.promise;
    return new Response(null, { status: 503 });
  };
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = realFetch; });
  const { draft } = initialLaunchState({ rules, publish: { available: true, reasons: [] } });
  const state = { amountsFor: quote, rules, draft: { ...draft, quote_type: quote, ...amounts } };
  await act(async () => root.render(withQueryClient(client, <LaunchMarketCaps rules={rules} state={state} />)));
  const read = () => [...container.querySelectorAll("dl")[0]!.querySelectorAll("dd")].map((cell) => {
    const seen = cell.cloneNode(true) as Element;
    for (const hidden of seen.querySelectorAll('[aria-hidden="true"], .sr-only')) hidden.remove();
    return seen.textContent;
  });
  const waiting = read();
  if (usd === "stalled") {
    // The deadline starts with the request, and the request leaves a tick after the page asks.
    await waitFor(() => asked, "the price request");
    await act(async () => deadline.abort());
    await waitFor(() => read()[0] !== "", "the figures in the coin");
  } else if (usd === null) await act(async () => { answer.resolve(); await settleQueries(client); });
  else {
    client.setQueryData<SocialPriceHistory | null>(priceQuery({ kind: "coin", id: quote, window: "1h" }).queryKey, () => ({
      presale_id: null, coin_type: quote, tier: "5m", from_ms: 0, points: [], price_usd: usd, price_as_of_ms: Date.now(),
      price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
    }));
    await waitFor(() => read()[0] !== "", "the market caps");
  }
  return { waiting, done: read() };
}

test("market caps hold their place while the dollar rate is read, and are never shown in the coin first", async (t) => {
  const { waiting, done } = await capsAround(t, "0.5");
  assert.deepEqual(waiting, ["", "", ""]);
  assert.deepEqual(done, ["$164", "$2.4K", "$1.9K"]);
});

test("with no dollar rate to be had, each market cap names its coin", async (t) => {
  assert.deepEqual((await capsAround(t, null)).done, ["327 SUI", "4.8K SUI", "3.8K SUI"]);
  for (const cap of (await capsAround(t, null, BROOK)).done) assert.match(cap, /^[\d.]+K? BROOK$/);
});

test("a price read that never answers ends, and the market caps stand in the coin", async (t) => {
  const { waiting, done } = await capsAround(t, "stalled");
  assert.deepEqual([waiting[0], done[0]], ["", "327 SUI"]);
});

test("a fresh draft whose suggested amounts are on their way holds the places, never dashes", async (t) => {
  const { waiting, done } = await capsAround(t, null, CREATE_SUI_QUOTE_TYPE, { virtual_quote: 0, graduation_target: 0 });
  assert.deepEqual([waiting, done], [["", "", ""], ["", "", ""]]);
});
