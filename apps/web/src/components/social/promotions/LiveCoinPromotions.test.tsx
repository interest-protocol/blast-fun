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
const { dropSentBoost, keepSentBoost, readSentBoost } = await import("./sent-boosts.ts");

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
const wallet = `0x${"a".repeat(64)}`;
const order = { promotion_id: id, coin_key: key, price_mist: offer.price_mist, price_version: "test", hours: 24, digest: null, pulled_reason: null };

/** The signed-in card of a wallet whose payment went out from this device `minutes` ago. */
async function sentCard(t: TestContext, minutes: number, answers: Readonly<{ read: PromotionRead; settle: () => Response | Promise<Response>; buy?: () => Response }>) {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/social/me/wallet")) return Response.json({ address: wallet, signer: "wallet", fee: "wallet", coins: [], as_of_ms: 1 });
    if (url.includes("/api/launchpad/promotions/")) return Response.json(answers.read);
    calls.push(url.endsWith("/settle") ? "settle" : init?.method === "POST" ? "buy" : "mine");
    return url.endsWith("/settle") ? answers.settle() : answers.buy!();
  });
  keepSentBoost(wallet, key, { id, until: null, at: Date.now() - minutes * 60_000 });
  const host = document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); host.remove(); dropSentBoost(wallet, key, id); });
  const client = createTestQueryClient();
  const show = (callsign: string | null) => act(async () => {
    root.render(withQueryClient(client, <AppRouterContext value={{} as never}>
      <SocialViewerProvider signedIn={callsign !== null} callsign={callsign} getAccessToken={async () => "token"}><LiveCoinPromotions coin={{ ...coin, listed: true }} /></SocialViewerProvider>
    </AppRouterContext>));
  });
  await show("buyer");
  const form = () => document.querySelector('section[aria-label="Boost $X69"]');
  const button = (label: string) => waitFor(() => [...document.querySelectorAll("button")].find((item) => item.textContent === label && !item.disabled), label);
  return { host, show, calls, form, button };
}

const paid = () => Response.json({ ...order, state: "paid", started_at_ms: Date.now(), ends_at_ms: Date.now() + 24 * HOUR });
const noAnswer = () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });

test("a payment whose tab was closed starts its boost on the next visit, even while every spot is taken", async (t) => {
  const { host, calls } = await sentCard(t, 1, { read: { ends_at_ms: null, offer: { ...offer, taken: 4, free_at_ms: Date.now() + HOUR } }, settle: paid });
  await waitFor(() => host.textContent!.includes("BoostedUntil") || null, "the boost it paid for");
  assert.deepEqual(calls, ["settle"]);
});

const expired = () => Response.json({ ...order, state: "expired", started_at_ms: null, ends_at_ms: null });

test("while a payment has no answer it can be checked, even a day later with nothing on sale", async (t) => {
  let settle = noAnswer;
  const { host, calls, button } = await sentCard(t, 25 * 60, { read: { ends_at_ms: null, offer: null }, settle: () => settle() });
  const check = await button("Check payment");
  settle = expired;
  const asked = calls.length;
  await act(() => check.click());
  await waitFor(() => calls.length > asked || null, "the first check");
  settle = paid;
  const again = await button("Check payment");
  await act(() => again.click());
  await waitFor(() => !host.textContent!.includes("Check payment") || null, "the answer");
  assert.ok(!calls.includes("buy"), "nothing was ordered again");
});

test("a payment sent from another tab stops this one from paying for the same boost", async (t) => {
  const other = "00000000-0000-4000-8000-000000000002";
  t.after(() => dropSentBoost(wallet, key, other));
  const { show, form, button } = await sentCard(t, 11, { read: { ends_at_ms: null, offer }, settle: expired, buy: () => assert.fail("nothing is ordered") });
  const open = await button("Boost 25 SUI");
  await act(() => open.click());
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  localStorage.setItem("blast.boosts", JSON.stringify({ [`${wallet}:${key}`]: { id: other, until: null, at: Date.now() } }));
  const pay = await button("Pay 25 SUI");
  await act(() => pay.click());
  await waitFor(() => form()!.textContent!.includes("You won’t pay twice") || null, "the other tab's payment");
  await show("someone");
  assert.equal(form(), null, "another account never sees it");
});

test("a payment another tab saw through while this one asks about it sells nothing more", async (t) => {
  let settle: () => Response | Promise<Response> = expired;
  const { calls, form, button } = await sentCard(t, 11, { read: { ends_at_ms: null, offer }, settle: () => settle(), buy: () => assert.fail("nothing is ordered") });
  const open = await button("Boost 25 SUI");
  await act(() => open.click());
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  const answer = Promise.withResolvers<Response>();
  settle = () => answer.promise;
  const pay = await button("Pay 25 SUI");
  await act(() => pay.click());
  await waitFor(() => calls.length === 2 || null, "the question");
  localStorage.setItem("blast.boosts", "{}");
  await act(() => window.dispatchEvent(Object.assign(new window.Event("storage"), { key: "blast.boosts" })));
  await button("Pay 25 SUI");
  answer.resolve(paid());
  assert.deepEqual(calls, ["settle", "settle"]);
});

test("a payment this browser could not write down is still there when the page comes back", async (t) => {
  const setItem = t.mock.method(Object.getPrototypeOf(localStorage) as Storage, "setItem", () => { throw new Error("QuotaExceededError"); });
  const { host, show, button } = await sentCard(t, 1, { read: { ends_at_ms: null, offer: null }, settle: noAnswer });
  await button("Check payment");
  await show(null);
  assert.ok(!host.textContent!.includes("Check payment"));
  await show("buyer");
  await button("Check payment");
  setItem.mock.restore();

  const other = { id: "00000000-0000-4000-8000-000000000002", until: null, at: Date.now() };
  localStorage.setItem("blast.boosts", JSON.stringify({ [`${wallet}:other`]: other, [`${wallet}:${key}`]: { ...other, at: 1 } }));
  assert.deepEqual(readSentBoost(wallet, "other"), other, "another tab's payment for another coin still counts");
  dropSentBoost(wallet, key, id);
  assert.equal(readSentBoost(wallet, key), null, "the order it replaced does not come back");
  assert.deepEqual(readSentBoost(wallet, "other"), other);
  dropSentBoost(wallet, "other", other.id);
});

test("an old payment is asked about once more before anyone pays again", async (t) => {
  let settle = expired;
  const { calls, form, button } = await sentCard(t, 11, { read: { ends_at_ms: null, offer }, settle: () => settle(), buy: () => assert.fail("nothing is ordered") });
  const open = await button("Boost 25 SUI");
  await act(() => open.click());
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  const digest = "9".repeat(44);
  settle = () => Response.json({ ...order, digest, state: "paid", started_at_ms: Date.now(), ends_at_ms: Date.now() + 24 * HOUR });
  const pay = await button("Pay 25 SUI");
  await act(() => pay.click());
  await waitFor(() => form()!.textContent!.includes("Paid.") || null, "the paid boost");
  assert.equal([...form()!.querySelectorAll("a")].find((link) => link.textContent === "View transaction")?.href, `https://suiscan.xyz/mainnet/tx/${digest}`);
  assert.deepEqual(calls, ["settle", "settle"]);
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
