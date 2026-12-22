import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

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
const { keepSentBoost } = await import("./sent-boosts.ts");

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
  const form = await waitFor(() => document.querySelector('section[aria-label="Boost $X69"]'), "the boost form");
  assert.match(form.textContent!, /On Trending at.*#2 to #5/);
  assert.equal(form.querySelector("button")!.textContent, "Sign in");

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

const id = "00000000-0000-4000-8000-000000000001";
const order = { promotion_id: id, coin_key: key, price_mist: offer.price_mist, price_version: "test", hours: 24, digest: null, pulled_reason: null };

/** The signed-in card of a trader whose payment went out from this device a moment ago. */
async function sentCard(t: TestContext, answers: Readonly<{ read: PromotionRead; settle: () => Response }>) {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/settle")) return answers.settle();
    assert.ok(url.includes("/api/launchpad/promotions/"), "nothing is ordered and no private orders are read");
    return Response.json(answers.read);
  });
  keepSentBoost(`buyer:${key}`, { id, until: null, at: Date.now() });
  const host = document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); host.remove(); keepSentBoost(`buyer:${key}`, null); });
  const client = createTestQueryClient();
  const show = (callsign: string | null) => act(async () => {
    root.render(withQueryClient(client, <AppRouterContext value={{} as never}>
      <SocialViewerProvider signedIn={callsign !== null} callsign={callsign} getAccessToken={async () => "token"}><LiveCoinPromotions coin={{ ...coin, listed: true }} /></SocialViewerProvider>
    </AppRouterContext>));
  });
  await show("buyer");
  return { host, show, settles: () => calls.filter((call) => call.endsWith("/settle")).length };
}

test("a payment whose tab was closed starts its boost on the next visit, even while every spot is taken", async (t) => {
  const now = Date.now();
  const { host, settles } = await sentCard(t, {
    read: { ends_at_ms: null, offer: { ...offer, taken: 4, free_at_ms: now + HOUR } },
    settle: () => Response.json({ ...order, state: "paid", started_at_ms: now, ends_at_ms: now + 24 * HOUR }),
  });
  await waitFor(() => host.textContent!.includes("BoostedUntil") || null, "the boost it paid for");
  assert.equal(settles(), 1);
});

test("while a payment has no answer it can only be checked, and never by another account", async (t) => {
  let answer = () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  const { host, show, settles } = await sentCard(t, { read: { ends_at_ms: null, offer }, settle: () => answer() });
  await act(() => host.querySelector("button")!.click());
  const form = () => document.querySelector('section[aria-label="Boost $X69"]');
  const press = await waitFor(() => [...form()?.querySelectorAll("button") ?? []].find((button) => button.textContent === "Check payment"), "the check");
  assert.match(form()!.textContent!, /You won’t pay twice/);
  answer = () => Response.json({ ...order, state: "paid", started_at_ms: Date.now(), ends_at_ms: Date.now() + 24 * HOUR });
  const before = settles();
  await act(() => press.click());
  await waitFor(() => form()!.textContent!.includes("Paid.") || null, "the paid boost");
  assert.equal(settles(), before + 1);
  await show("someone");
  assert.equal(form(), null, "the form closes with its account");
});

test("the order names the end the buyer was shown, and a boost paid for since comes back with its new end", async (t) => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ status: "refused", reason: "changed", ends_at_ms: 9_000 });
  });
  const outcome = await buyPromotion({
    api: { getAccessToken: async () => "token" }, address: `0x${"a".repeat(64)}`, signer: { signTransaction: async () => assert.fail("nothing to sign") } as never,
    coinKey: key, offer, shownEndMs: null, onStep: () => undefined, onSend: () => assert.fail("nothing goes out"),
  });
  assert.deepEqual(bodies, [{ coin_key: key, ends_at_ms: null }]);
  assert.ok("error" in outcome && outcome.endsAtMs === 9_000 && outcome.error.includes("promotion_changed"));
});
