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

/** The open name form of a signed-in buyer. `calls` lists each order, and the id each check asked about; a `read` of null is a server error. */
async function nameForm(t: TestContext, answers: Readonly<{ buy: () => Response; settle?: () => Response; read?: (key: string) => CoinNameRead | null; usdcAtoms?: () => string }>) {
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
      const read = answers.read ? answers.read(asked) : { offer, name: null };
      return read ? Response.json(read) : Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    }
    if (init?.method !== "POST") return Response.json({ promotions: [], offer: null });
    calls.push(url.endsWith("/settle") ? url.split("/").at(-2)! : "buy");
    return url.endsWith("/settle") ? answers.settle!() : answers.buy();
  });
  const host = document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  t.after(async () => { await act(() => root.unmount()); host.remove(); });
  await act(async () => {
    root.render(withQueryClient(client, <AppRouterContext value={{} as never}>
      <SocialViewerProvider signedIn callsign="buyer" getAccessToken={async () => "token"}><ToastRoute show={() => undefined}><LiveCoinPromotions coin={{ key, symbol: "X69", iconUrl: null, coinType: key, quoteSymbol: "SUI", listed: false }} /></ToastRoute></SocialViewerProvider>
    </AppRouterContext>));
  });
  const buttons = () => [...document.querySelectorAll("button")];
  /** A button by its words, once its last action is over. */
  const blocked = (label: string) => waitFor(() => buttons().find((item) => item.textContent === label && item.getAttribute("aria-busy") !== "true"), label);
  /** Presses a button that is on. */
  const press = async (label: string) => {
    const found = await waitFor(() => buttons().find((item) => item.textContent === label && item.getAttribute("aria-disabled") !== "true"), label);
    await act(() => found.click());
  };
  const pressBlocked = async (label: string) => { const found = await blocked(label); await act(() => found.click()); };
  const field = () => waitFor(() => document.querySelector<HTMLInputElement>("input"), "the name field");
  const open = async () => {
    const offered = await waitFor(() => buttons().find((item) => host.contains(item) && item.textContent?.includes("50 USDC")), "the name offer");
    await act(() => offered.click());
    await field();
  };
  await open();
  return {
    calls, reads, client, blocked, press, pressBlocked, field,
    reopen: async () => {
      await act(() => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      await waitFor(() => document.querySelector("input") === null || null, "the form to close");
      await open();
    },
    type: async (name: string) => {
      const input = await field();
      await act(() => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, name);
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    },
  };
}

/** Runs `press` twice in a row at one moment, as a double tap does, then lets half a second pass. */
async function doubleTap(t: TestContext, first: () => Promise<void>, second: () => Promise<void>) {
  // A slow machine must not turn the double tap into two presses.
  let clock = performance.now();
  t.mock.method(performance, "now", () => clock);
  await first();
  await second();
  clock += 600;
}

test("checking a name's payment asks about that order and never orders again, also after closing the form", async (t) => {
  let settle = () => refused("payment_pending");
  let owner: CoinNameRead["name"] = null;
  const { calls, client, press, field, reopen } = await nameForm(t, {
    buy: () => Response.json({ ...order, state: "held" }),
    settle: () => settle(),
    read: (asked) => ({ offer, name: asked === "x69" ? owner : null }),
  });
  await press("Pay 50 USDC");
  assert.ok((await field()).readOnly, "the name that may be paid for stays as it is");
  // The name has an owner by now: this buyer, as it may turn out.
  const ownedBy = (next: CoinNameRead["name"]) => { owner = next; return act(() => client.invalidateQueries({ queryKey: ["coin-name", "x69"] })); };
  await ownedBy({ name: "x69", coin_key: key, ends_at_ms: Date.now() + 1e9 });
  await press("Check payment");
  await ownedBy(null);
  await reopen();
  settle = () => Response.json({ ...order, state: "expired" });
  await doubleTap(t, () => press("Check payment"), () => press("Try again"));
  assert.deepEqual(calls, ["buy", order.order_id, order.order_id], "the second tap of a double tap never pays");
});

test("a name form whose sale closed stays off, whatever is pressed or typed", async (t) => {
  let answer: () => CoinNameRead | null = () => ({ offer, name: null });
  const { calls, reads, press, pressBlocked, blocked, type } = await nameForm(t, {
    buy: () => { answer = () => null; return refused("closed"); },
    read: (asked) => asked === key ? answer() : { offer, name: null },
  });
  await press("Pay 50 USDC");
  await blocked("Names aren’t on sale");
  for (const next of [() => null, () => ({ offer: null, name: null })]) {
    answer = next;
    const asked = reads.length;
    await pressBlocked("Names aren’t on sale");
    await waitFor(() => reads.slice(asked).includes(key) || null, "the offer read again");
    await blocked("Names aren’t on sale");
  }
  await type("x69army");
  await blocked("Names aren’t on sale");
  assert.deepEqual(calls, ["buy"]);
});

test("a buyer owed a refund still reads so once the sale has closed", async (t) => {
  let onSale = true;
  const { client, press, blocked } = await nameForm(t, {
    buy: () => Response.json({ ...order, state: "held" }),
    settle: () => refused("paid_name_taken"),
    read: () => ({ offer: onSale ? offer : null, name: null }),
  });
  await press("Pay 50 USDC");
  onSale = false;
  await act(() => client.invalidateQueries({ queryKey: ["coin-name", key] }));
  await press("Check payment");
  await blocked("Names aren’t on sale");
  assert.match(document.body.textContent!, /We’ll refund you/);
});

test("the second tap of a double tap on a refusal never pays, and a real press does", async (t) => {
  let usdcAtoms = "0";
  const { calls, reads, press, pressBlocked, blocked, type } = await nameForm(t, { buy: () => refused("cannot_pay"), usdcAtoms: () => usdcAtoms });
  await press("Pay 50 USDC");
  await blocked("Not enough USDC");
  await type("x69army");
  await waitFor(() => reads.includes("x69army") || null, "the new name checked");
  usdcAtoms = offer.price_units;
  await doubleTap(t, () => pressBlocked("Not enough USDC"), () => press("Pay 50 USDC"));
  assert.deepEqual(calls, ["buy"], "the press that brought Pay back does not pay too");
  await press("Pay 50 USDC");
  await waitFor(() => calls.length === 2 || null, "a real press");
});
