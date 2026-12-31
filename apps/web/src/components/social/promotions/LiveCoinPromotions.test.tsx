import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { PromotionRead } from "@blast/core/modules/social/contracts/promotions.ts";
import type { SentBoost } from "./sent-boosts.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { LiveCoinPromotions } = await import("./LiveCoinPromotions.tsx");
const { buyPromotion } = await import("./promotion-flow.ts");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { dropSentBoost, keepSentBoost, readSentBoost } = await import("./sent-boosts.ts");

const HOUR = 3_600_000;
const key = `0x${"4".repeat(64)}::x69::X69`;
const coin = { key, symbol: "X69", iconUrl: null, coinType: key, quoteSymbol: "SUI" };
const offer = { price_mist: "25000000000", price_version: "test", hours: 24, spots: 4, taken: 1, free_at_ms: null };

/** No name is for sale: the card shows only the boost. */
const namesClosed = (url: string) => url.includes("/api/launchpad/coin-names/") ? Response.json({ sale: null, offer: null, name: null }) : null;

test("anyone sees whether a coin is boosted and can pay for it, without signing in", async (t) => {
  let answer: PromotionRead = { ends_at_ms: null, offer };
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return namesClosed(String(input)) ?? Response.json(answer);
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

  assert.match(await show({ ends_at_ms: null, offer }), /Anyone can pay.*Boost on Home#2 to #5 for 24 hoursBoost 25 SUI/);
  await act(() => host.querySelector("button")!.click());
  const form = await waitFor(() => document.querySelector('section[aria-label="Boost $X69"]'), "the boost form");
  assert.match(form.textContent!, /On Trending, Top 10 and Launches.*#2 to #5/);
  assert.equal(form.querySelector("button")!.textContent, "Sign in");

  const now = Date.now();
  assert.match(await show({ ends_at_ms: now + 5 * HOUR, offer }), /BoostedUntil .+Add 24h 25 SUI/);
  assert.match(await show({ ends_at_ms: now + 30 * HOUR, offer }), /BoostedUntil .+Add more from [^S]*$/, "a day ahead is the most a coin can hold");
  assert.match(await show({ ends_at_ms: null, offer: { ...offer, taken: 4, free_at_ms: now + HOUR } }), /All spots are takenNext one opens [^S]*$/);
  assert.equal(await show({ ends_at_ms: null, offer: null }), "", "nothing to show while sales are closed");
  assert.ok(calls.every((call) => /\/api\/launchpad\/(promotions|coin-names)\//.test(call)), "only the shared public reads");
  calls.length = 0;
  assert.equal(await show({ ends_at_ms: null, offer }, { ...coin, listed: true, quoteSymbol: "TSUI" }), "");
  assert.deepEqual(calls, [], "a test launch has nothing to read");
});

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const wallet = `0x${"a".repeat(64)}`;
const order = { promotion_id: id, coin_key: key, price_mist: offer.price_mist, price_version: "test", hours: 24, digest: null, pulled_reason: null };

/** The signed-in card of a wallet whose payment went out from this device `minutes` ago. */
async function sentCard(t: TestContext, minutes: number, answers: Readonly<{ read: PromotionRead; settle: () => Response | Promise<Response>; buy?: () => Response | Promise<Response>; suiAtoms?: () => string | Promise<string>; payer?: () => string }>, cards = 1) {
  const calls: string[] = [];
  // One toast per id, as the shell shows them.
  const toasts = new Map<string | undefined, readonly [string, string | null | undefined]>();
  let balance: Response | null = null;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("balance_coin=")) {
      balance = null;
      balance = Response.json({ address: wallet, coin_type: SUI_COIN_TYPE, atoms: await answers.suiAtoms!(), as_of_ms: 1 });
      return balance;
    }
    if (url.includes("/api/social/me/wallet")) return Response.json({ address: answers.payer?.() ?? wallet, signer: "wallet", fee: "wallet", coins: [], as_of_ms: 1 });
    const names = namesClosed(url);
    if (names) return names;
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
      <SocialViewerProvider signedIn={callsign !== null} callsign={callsign} getAccessToken={async () => "token"}><ToastRoute show={(title, options) => { toasts.set(options?.id, [title, options?.transaction?.digest]); }}>{Array.from({ length: cards }, (_, card) => <LiveCoinPromotions key={card} coin={{ ...coin, listed: true }} />)}</ToastRoute></SocialViewerProvider>
    </AppRouterContext>));
  });
  await show("buyer");
  const form = () => document.querySelector('section[aria-label="Boost $X69"]');
  const button = (label: string) => waitFor(() => [...document.querySelectorAll("button")].find((item) => item.textContent === label && !item.disabled), label);
  /** The page reads the coin's boost again, as it does by itself after a while. */
  const readAgain = () => act(() => client.invalidateQueries());
  const press = async (label: string) => { const found = await button(label); await act(() => found.click()); };
  const close = async () => {
    await act(() => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await waitFor(() => form() === null || null, "the form to close");
  };
  /** The form has read the balance `suiAtoms` just answered, and had two looks' time to act on it. */
  const balanceHeard = () => {
    let looks = 0;
    return waitFor(() => (balance?.bodyUsed && ++looks > 2) || null, "the balance to be read");
  };
  /** Another tab of this browser sends a payment for the same coin. */
  const sendElsewhere = async (order: string, terms?: SentBoost["terms"]) => {
    localStorage.setItem("blast.boosts", JSON.stringify({ [`${wallet}:${key}`]: { id: order, until: null, terms, at: Date.now() } }));
    await act(() => window.dispatchEvent(Object.assign(new window.Event("storage"), { key: "blast.boosts" })));
  };
  return { host, show, calls, toasts: () => [...toasts.values()], form, button, press, close, readAgain, sendElsewhere, balanceHeard };
}

const digest = "9".repeat(44);
const paid = () => Response.json({ ...order, digest, state: "paid", started_at_ms: Date.now(), ends_at_ms: Date.now() + 24 * HOUR });
const noAnswer = () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });

test("a payment whose tab was closed starts its boost on the next visit, even while every spot is taken", async (t) => {
  const { host, calls, toasts } = await sentCard(t, 1, { read: { ends_at_ms: null, offer: { ...offer, taken: 4, free_at_ms: Date.now() + HOUR } }, settle: paid });
  await waitFor(() => host.textContent!.includes("BoostedUntil") || null, "the boost it paid for");
  assert.deepEqual(calls, ["settle"]);
  assert.deepEqual(toasts(), [["$X69 boosted", digest]], "confirmed once, with its transaction");
  assert.equal(readSentBoost(wallet, key), null, "the next visit has nothing left to confirm");
});

test("a boost that ended before anyone came back is not announced", async (t) => {
  const { toasts } = await sentCard(t, 30 * 60, { read: { ends_at_ms: null, offer }, settle: () => Response.json({ ...order, digest, state: "paid", started_at_ms: Date.now() - 25 * HOUR, ends_at_ms: Date.now() - HOUR }) });
  await waitFor(() => readSentBoost(wallet, key) === null || null, "the stale payment to go");
  assert.deepEqual(toasts(), []);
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
  const { calls, toasts, form, button } = await sentCard(t, 11, { read: { ends_at_ms: null, offer }, settle: () => settle(), buy: () => assert.fail("nothing is ordered") });
  const open = await button("Boost 25 SUI");
  await act(() => open.click());
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  settle = paid;
  const pay = await button("Pay 25 SUI");
  await act(() => pay.click());
  await waitFor(() => form() === null || null, "the window to close on the paid boost");
  assert.deepEqual(toasts(), [["$X69 boosted", digest]]);
  assert.deepEqual(calls, ["settle", "settle"]);
});

for (const from of ["window", "card"] as const) {
  test(`an old payment that turns out paid, for a boost that has ended, still gets its answer when its buyer asks from the ${from}`, async (t) => {
    let settle = expired;
    const { toasts, form, button, press } = await sentCard(t, 30 * 60, { read: { ends_at_ms: null, offer: from === "window" ? offer : null }, settle: () => settle(), buy: () => assert.fail("nothing is ordered") });
    if (from === "window") {
      await press("Boost 25 SUI");
      await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
    } else {
      // The card asks by itself when it opens, and nobody waits for that answer.
      await button("Check payment");
    }
    settle = () => Response.json({ ...order, digest, state: "paid", started_at_ms: Date.now() - 25 * HOUR, ends_at_ms: Date.now() - HOUR });
    await press(from === "window" ? "Pay 25 SUI" : "Check payment");
    await waitFor(() => toasts().length > 0 || null, "the answer in the corner");
    assert.deepEqual(toasts(), [["$X69 was boosted", digest]]);
    assert.ok(form() === null);
  });
}

test("a buyer without enough SUI is told on the button, and pressing it reads the balance and pays nothing", async (t) => {
  let suiAtoms = "24999999999";
  let reads = 0;
  const refused = () => Response.json({ status: "refused", reason: "cannot_pay" });
  const { calls, form, button, press } = await sentCard(t, 11, { read: { ends_at_ms: null, offer }, settle: expired, buy: refused, suiAtoms: () => { reads += 1; return suiAtoms; } });
  await press("Boost 25 SUI");
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  await press("Pay 25 SUI");
  await button("Not enough SUI");
  assert.match(form()!.textContent!, /Add SUI to your Blast wallet\..*promotion_cannot_pay/);
  const asked = calls.length;
  await press("Not enough SUI");
  await waitFor(() => reads === 1 || null, "the balance");
  await button("Not enough SUI");
  suiAtoms = offer.price_mist;
  await press("Not enough SUI");
  await button("Pay 25 SUI");
  assert.equal(calls.length, asked, "no order until Pay itself is pressed");
});

// Astra, 2026-12-31: Pay took whatever wallet the read at the press named.
test("a boost is never paid from a wallet the page did not show", async (t) => {
  let payer = wallet;
  const { calls, form, press, button } = await sentCard(t, 11, { read: { ends_at_ms: null, offer }, settle: expired, buy: noAnswer, payer: () => payer });
  await press("Boost 25 SUI");
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  payer = `0x${"b".repeat(64)}`;
  await press("Pay 25 SUI");
  await button("Try again");
  assert.match(form()!.textContent!, /Your wallet changed, and nothing was paid.*promotion_wallet_changed/);
  assert.equal(calls.includes("buy"), false);
});

test("the form keeps the price being paid until that payment ends, closed and opened again too", async (t) => {
  t.after(() => dropSentBoost(wallet, key, other));
  let clock = performance.now();
  t.mock.method(performance, "now", () => clock);
  const read: { ends_at_ms: null; offer: PromotionRead["offer"] } = { ends_at_ms: null, offer };
  let answer = Promise.withResolvers<Response>();
  const { host, calls, form, button, press, close, readAgain, sendElsewhere } = await sentCard(t, 11, { read, settle: expired, buy: () => answer.promise });
  const reprice = async (sui: number) => {
    read.offer = { ...offer, price_mist: `${sui}000000000` };
    await readAgain();
    await waitFor(() => host.textContent!.includes(`${sui} SUI`) || null, "the new price on the card");
  };
  await press("Boost 25 SUI");
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  await press("Pay 25 SUI");
  await waitFor(() => calls.includes("buy") || null, "the order");
  await reprice(30);
  await close();
  await press("Boost 30 SUI");
  await waitFor(() => form()?.textContent!.includes("Preparing") || null, "the payment under way");
  assert.match(form()!.textContent!, /25 SUI for 24 hours/);
  await act(() => answer.resolve(noAnswer()));
  await button("Try again");
  assert.match(form()!.textContent!, /30 SUI for 24 hours/, "nothing was paid, so the price is today's");
  answer = Promise.withResolvers();
  // Any sooner would be a double tap.
  clock += 600;
  await press("Try again");
  await act(() => answer.resolve(Response.json({ ...order, promotion_id: other, price_mist: "30000000000", state: "held", started_at_ms: null, ends_at_ms: null })));
  await button("Check payment");
  await reprice(35);
  assert.match(form()!.textContent!, /30 SUI for 24 hours/, "it may still be paid at this price");
  await sendElsewhere(other, { price_mist: "28000000000", hours: 24 });
  assert.match(form()!.textContent!, /28 SUI for 24 hours/, "each payment has its own price");
  await sendElsewhere(other);
  assert.match(form()!.textContent!, /35 SUI for 24 hours/, "a payment from before prices were kept has none");
  read.offer = { ...offer, price_mist: "40000000000", taken: 4, free_at_ms: Date.now() + HOUR };
  await readAgain();
  await waitFor(() => /40 SUI for 24 hours/.test(form()!.textContent!) || null, "today's price, with every spot taken");
});

test("a refusal that comes after the form was closed does not stand in the way of the next payment", async (t) => {
  t.after(() => dropSentBoost(wallet, key, other));
  const answer = Promise.withResolvers<Response>();
  const balances = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
  let reads = 0;
  let asked = 0;
  const read = { ends_at_ms: null, get offer() { reads += 1; return offer; } };
  const { calls, form, button, press, close, sendElsewhere, balanceHeard } = await sentCard(t, 11, {
    read, settle: expired, suiAtoms: () => balances[asked++]!.promise,
    buy: () => calls.filter((call) => call === "buy").length === 1 ? answer.promise : Response.json({ status: "refused", reason: "cannot_pay" }),
  });
  await press("Boost 25 SUI");
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  await press("Pay 25 SUI");
  await waitFor(() => calls.includes("buy") || null, "the order");
  await close();
  const before = reads;
  await act(() => answer.resolve(Response.json({ status: "refused", reason: "cannot_pay" })));
  await waitFor(() => reads > before || null, "the refusal, after which the card reads the coin again");
  await press("Boost 25 SUI");
  await press("Pay 25 SUI");
  await press("Not enough SUI");
  await waitFor(() => asked === 1 || null, "the balance");
  await close();
  await press("Boost 25 SUI");
  await act(() => balances[0]!.resolve("0"));
  await balanceHeard();
  await button("Pay 25 SUI");
  await press("Pay 25 SUI");
  await press("Not enough SUI");
  await waitFor(() => asked === 2 || null, "the balance again");
  await sendElsewhere(other, { price_mist: "28000000000", hours: 24 });
  assert.match(form()!.textContent!, /28 SUI for 24 hours/, "another tab's payment shows while this one checks");
  localStorage.setItem("blast.boosts", "{}");
  await act(() => window.dispatchEvent(Object.assign(new window.Event("storage"), { key: "blast.boosts" })));
  await act(() => balances[1]!.resolve("0"));
  await balanceHeard();
  await button("Pay 25 SUI");
});

test("the second tap of a double tap on a boost's check never pays", async (t) => {
  t.after(() => dropSentBoost(wallet, key, other));
  let settle = expired;
  const { calls, form, button } = await sentCard(t, 11, { read: { ends_at_ms: null, offer }, settle: () => settle(), buy: noAnswer });
  const open = await button("Boost 25 SUI");
  await act(() => open.click());
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  settle = noAnswer;
  localStorage.setItem("blast.boosts", JSON.stringify({ [`${wallet}:${key}`]: { id: other, until: null, at: Date.now() - 11 * 60_000 } }));
  await act(() => window.dispatchEvent(Object.assign(new window.Event("storage"), { key: "blast.boosts" })));
  const inForm = (label: string) => waitFor(() => [...form()!.querySelectorAll("button")].find((item) => item.textContent === label && item.getAttribute("aria-busy") !== "true"), label);
  const check = await inForm("Check payment");
  // A slow machine must not turn the double tap into two presses.
  const clock = performance.now();
  t.mock.method(performance, "now", () => clock);
  settle = expired;
  await act(() => check.click());
  const pay = await inForm("Pay 25 SUI");
  const asked = calls.length;
  await act(() => pay.click());
  assert.equal(calls.length, asked, "neither a check nor an order");
});

test("a double tap on Pay never accepts a boost that changed in between", async (t) => {
  const { calls, form, button } = await sentCard(t, 11, {
    read: { ends_at_ms: null, offer }, settle: expired,
    buy: () => Response.json({ status: "refused", reason: "changed", ends_at_ms: Date.now() + HOUR }),
  });
  const open = await button("Boost 25 SUI");
  await act(() => open.click());
  const pay = () => waitFor(() => [...form()!.querySelectorAll("button")].find((item) => item.textContent === "Pay 25 SUI" && item.getAttribute("aria-busy") !== "true"), "Pay");
  const first = await pay();
  // A slow machine must not turn the double tap into two presses.
  const clock = performance.now();
  t.mock.method(performance, "now", () => clock);
  await act(() => first.click());
  await waitFor(() => calls.includes("buy") || null, "the order");
  await waitFor(() => form()?.textContent!.includes("Boosted until") || null, "the new end");
  const second = await pay();
  await act(() => second.click());
  assert.equal(calls.filter((call) => call === "buy").length, 1);
});

test("a boost refused for want of a spot can be paid for once one opens, without a press to ask", async (t) => {
  let free: number | null = null;
  const read = { ends_at_ms: null, get offer() { return { ...offer, taken: free === null ? 1 : 4, free_at_ms: free }; } };
  const { form, button, press } = await sentCard(t, 11, { read, settle: expired, buy: () => { free = Date.now() + 700; return Response.json({ status: "refused", reason: "no_spot" }); } });
  await press("Boost 25 SUI");
  await press("Pay 25 SUI");
  await waitFor(() => form()?.textContent!.includes("All spots are taken") || null, "the refusal");
  await button("Pay 25 SUI");
  assert.ok(!form()!.textContent!.includes("promotion_no_spot"));
});

test("two cards confirm one payment once, and the open window closes whichever of them tells it", async (t) => {
  let settle = expired;
  const { toasts, form, button } = await sentCard(t, 11, { read: { ends_at_ms: null, offer }, settle: () => settle(), buy: () => assert.fail("nothing is ordered") }, 2);
  const open = await button("Boost 25 SUI");
  await act(() => open.click());
  await waitFor(() => form()?.textContent!.includes("we’ll refund it") || null, "what became of the last payment");
  settle = paid;
  const pay = await button("Pay 25 SUI");
  await act(() => pay.click());
  await waitFor(() => form() === null || null, "the window to close");
  assert.deepEqual(toasts(), [["$X69 boosted", digest]]);
  assert.equal(readSentBoost(wallet, key), null);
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
