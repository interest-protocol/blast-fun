import assert from "node:assert/strict";
import test from "node:test";

import type { PromotionRead } from "@blast/core/modules/social/contracts/promotions.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { LiveCoinPromotions } = await import("./LiveCoinPromotions.tsx");
const { buyPromotion } = await import("./promotion-flow.ts");

const HOUR = 3_600_000;
const key = `0x${"4".repeat(64)}::x69::X69`;
const coin = { key, symbol: "X69", iconUrl: null, coinType: key, quoteSymbol: "SUI" };
const offer = { price_mist: "25000000000", price_version: "test", hours: 24, spots: 4, taken: 1, free_at_ms: null };

test("anyone sees whether a coin is boosted and can pay for it, without signing in", async (t) => {
  let answer: PromotionRead = { ends_at_ms: null, offer };
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return Response.json(answer);
  });
  const host = document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); host.remove(); });
  const show = async (read: PromotionRead, shown: Parameters<typeof LiveCoinPromotions>[0]["coin"] = { ...coin, listed: true }) => {
    answer = read;
    const client = createTestQueryClient();
    await act(async () => {
      root.render(withQueryClient(client, <AppRouterContext key={JSON.stringify(read)} value={{} as never}>
        <SocialViewerProvider signedIn={false} callsign={null} getAccessToken={async () => null}><LiveCoinPromotions coin={shown} /></SocialViewerProvider>
      </AppRouterContext>));
    });
    await act(async () => { await settleQueries(client); });
    return host.textContent!;
  };

  assert.match(await show({ ends_at_ms: null, offer }), /Anyone can pay.*Trending boost#2 to #5 for 24 hoursBoost 25 SUI/);
  await act(() => host.querySelector("button")!.click());
  const form = await waitFor(() => document.querySelector('form[aria-label="Boost $X69"]'), "the boost form");
  assert.match(form.textContent!, /Starts on Trending at.*#3/);
  assert.equal(form.querySelector('button[type="submit"]')!.textContent, "Sign in");

  const now = Date.now();
  assert.match(await show({ ends_at_ms: now + 5 * HOUR, offer }), /BoostedUntil .+Add 24h 25 SUI/);
  assert.match(await show({ ends_at_ms: now + 30 * HOUR, offer }), /BoostedUntil .+Add more from [^S]*$/, "a day ahead is the most a coin can hold");
  assert.match(await show({ ends_at_ms: null, offer: { ...offer, taken: 4, free_at_ms: now + HOUR } }), /All spots are takenNext one opens [^S]*$/);
  assert.equal(await show({ ends_at_ms: null, offer: null }), "", "nothing to show while sales are closed");
  assert.ok(calls.every((call) => call.includes("/api/launchpad/promotions/")), "only the shared public read");
  calls.length = 0;
  assert.equal(await show({ ends_at_ms: null, offer }, { ...coin, listed: true, quoteSymbol: "TSUI" }), "");
  assert.deepEqual(calls, [], "a test launch has nothing to read");
});

test("the order names the end the buyer was shown, and a boost paid for since comes back with its new end", async (t) => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ status: "refused", reason: "changed", ends_at_ms: 9_000 });
  });
  const outcome = await buyPromotion({
    api: { getAccessToken: async () => "token" }, address: `0x${"a".repeat(64)}`, signer: { signTransaction: async () => assert.fail("nothing to sign") } as never,
    coinKey: key, offer, shownEndMs: null, onStep: () => undefined,
  });
  assert.deepEqual(bodies, [{ coin_key: key, ends_at_ms: null }]);
  assert.ok("error" in outcome && outcome.endsAtMs === 9_000 && outcome.error.includes("promotion_changed"));
});
