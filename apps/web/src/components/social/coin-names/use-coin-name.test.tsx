import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { CoinNameRead } from "@blast/core/modules/social/contracts/coin-names.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

process.env.NEXT_PUBLIC_BLAST_COIN_NAMES = "1";
const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { LiveCoinPromotions } = await import("../promotions/LiveCoinPromotions.tsx");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");

const key = `0x${"4".repeat(64)}::x69::X69`;
const wallet = `0x${"a".repeat(64)}`;
const offer = { price_units: "50000000", price_version: "test", days: 365 };
const order = {
  order_id: "00000000-0000-4000-8000-000000000001", coin_key: key, name: "x69", ...offer,
  digest: null, started_at_ms: null, ends_at_ms: null, revoked_reason: null,
};
const refused = (reason: string) => Response.json({ status: "refused", reason });

/** The open name form of a signed-in buyer. `calls` lists what asked for money or for a payment's result. */
async function nameForm(t: TestContext, answers: Readonly<{ buy: () => Response; settle?: () => Response; read?: (key: string) => CoinNameRead; usdcAtoms?: () => string }>) {
  const calls: string[] = [];
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("balance_coin=")) return Response.json({ address: wallet, coin_type: USDC_COIN_TYPE, atoms: answers.usdcAtoms!(), as_of_ms: 1 });
    if (url.includes("/api/social/me/wallet")) return Response.json({ address: wallet, signer: "wallet", fee: "wallet", coins: [], as_of_ms: 1 });
    if (url.includes("/api/launchpad/promotions/")) return Response.json({ ends_at_ms: null, offer: null });
    if (url.includes("/api/launchpad/coin-names/")) {
      const asked = decodeURIComponent(url.split("/").at(-1)!);
      reads.push(asked);
      return Response.json(answers.read?.(asked) ?? { offer, name: null });
    }
    if (init?.method !== "POST") return Response.json({ promotions: [], offer: null });
    calls.push(url.endsWith("/settle") ? "settle" : "buy");
    return url.endsWith("/settle") ? answers.settle!() : answers.buy();
  });
  const host = document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); host.remove(); });
  await act(async () => {
    root.render(withQueryClient(createTestQueryClient(), <AppRouterContext value={{} as never}>
      <SocialViewerProvider signedIn callsign="buyer" getAccessToken={async () => "token"}><ToastRoute show={() => undefined}><LiveCoinPromotions coin={{ key, symbol: "X69", iconUrl: null, coinType: key, quoteSymbol: "SUI", listed: false }} /></ToastRoute></SocialViewerProvider>
    </AppRouterContext>));
  });
  const button = (label: string) => waitFor(() => [...document.querySelectorAll("button")].find((item) => item.textContent === label && item.getAttribute("aria-disabled") !== "true"), label);
  const blocked = (label: string) => waitFor(() => [...document.querySelectorAll("button")].find((item) => item.textContent === label), label);
  const open = await waitFor(() => [...document.querySelectorAll("button")].find((item) => item.textContent?.includes("50 USDC")), "the name offer");
  await act(() => open.click());
  const field = await waitFor(() => document.querySelector<HTMLInputElement>("input"), "the name field");
  const type = (name: string) => act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, name);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  return { calls, reads, button, blocked, field, type };
}

test("checking a name's payment asks about that order and never orders again", async (t) => {
  let settle = () => refused("payment_pending");
  const { calls, button, field } = await nameForm(t, {
    buy: () => Response.json({ ...order, state: "held" }),
    settle: () => settle(),
    // The name has an owner by now: this buyer, as it may turn out.
    read: (asked) => ({ offer, name: asked === "x69" && calls.length > 0 ? { name: "x69", coin_key: key, ends_at_ms: Date.now() + 1e9 } : null }),
  });
  const pay = await button("Pay 50 USDC");
  await act(() => pay.click());
  const check = await button("Check payment");
  assert.ok(field.readOnly, "the name that may be paid for stays as it is");
  await act(() => check.click());
  const again = await button("Check payment");
  settle = () => Response.json({ ...order, state: "paid", digest: "9".repeat(44), started_at_ms: 1, ends_at_ms: Date.now() + 1e9 });
  await act(() => again.click());
  await waitFor(() => document.body.textContent!.includes("View transaction") || null, "the bought name");
  assert.deepEqual(calls, ["buy", "settle", "settle"]);
});

test("a name form whose sale closed stays off, whatever is pressed or typed", async (t) => {
  let onSale = true;
  const { calls, reads, button, blocked, type } = await nameForm(t, {
    buy: () => { onSale = false; return refused("closed"); },
    read: () => ({ offer: onSale ? offer : null, name: null }),
  });
  const pay = await button("Pay 50 USDC");
  await act(() => pay.click());
  const closed = await blocked("Names aren’t on sale");
  const asked = reads.length;
  await act(() => closed.click());
  await waitFor(() => reads.slice(asked).includes(key) || null, "the offer read again");
  await type("x69army");
  await blocked("Names aren’t on sale");
  assert.deepEqual(calls, ["buy"]);
});

test("the second tap of a double tap on a refusal never pays", async (t) => {
  let usdcAtoms = "0";
  const { calls, button, blocked, type } = await nameForm(t, { buy: () => refused("cannot_pay"), usdcAtoms: () => usdcAtoms });
  const pay = await button("Pay 50 USDC");
  await act(() => pay.click());
  await blocked("Not enough USDC");
  await type("x69army");
  const short = await blocked("Not enough USDC");
  usdcAtoms = offer.price_units;
  // A slow machine must not turn the double tap into two presses.
  let clock = performance.now();
  t.mock.method(performance, "now", () => clock);
  await act(() => short.click());
  const back = await button("Pay 50 USDC");
  await act(() => back.click());
  assert.deepEqual(calls, ["buy"], "the press that brought Pay back does not pay too");
  clock += 600;
  await act(() => back.click());
  await waitFor(() => calls.length === 2 || null, "a real press");
});
