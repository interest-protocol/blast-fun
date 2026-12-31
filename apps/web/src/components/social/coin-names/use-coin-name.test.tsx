import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { CoinNameRead } from "@blast/core/modules/social/contracts/coin-names.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { installTestDom, recordClipboardWrites, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { onlineManager } = await import("@tanstack/react-query");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { useBoughtName, useCoinNameRead } = await import("./use-coin-name.ts");
const { CoinPromoteLink, LiveCoinName, LiveCoinPromotions } = await import("../promotions/LiveCoinPromotions.tsx");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
type Told = Parameters<Parameters<typeof ToastRoute>[0]["show"]>;

const key = `0x${"4".repeat(64)}::x69::X69`;
const wallet = `0x${"a".repeat(64)}`;
const offer = { price_mist: "50000000000", price_version: "test", days: 365 };
const order = {
  order_id: "00000000-0000-4000-8000-000000000001", coin_key: key, name: "x69", price_units: offer.price_mist, currency: "SUI", price_version: "test", days: 365,
  digest: null, started_at_ms: null, ends_at_ms: null, revoked_reason: null,
};
const refused = (reason: string) => Response.json({ status: "refused", reason });

/** The open name form of a signed-in buyer. `calls` lists each order, and the id each check asked about; `told` lists the corner messages; a `read` of null is a server error. */
async function nameForm(t: TestContext, answers: Readonly<{ buy: () => Response | Promise<Response>; settle?: () => Response; read?: (key: string) => CoinNameRead | null | Promise<CoinNameRead>; suiAtoms?: () => string; payer?: () => string }>) {
  const calls: string[] = [];
  const reads: string[] = [];
  const told: Told[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("balance_coin=")) return Response.json({ address: wallet, coin_type: SUI_COIN_TYPE, atoms: answers.suiAtoms!(), as_of_ms: 1 });
    if (url.includes("/api/social/me/wallet")) return Response.json({ address: answers.payer?.() ?? wallet, signer: "wallet", fee: "wallet", coins: [], as_of_ms: 1 });
    if (url.includes("/api/launchpad/promotions/")) return Response.json({ ends_at_ms: null, offer: null });
    if (url.includes("/api/launchpad/coin-names/")) {
      const asked = decodeURIComponent(url.split("/").at(-1)!);
      reads.push(asked);
      const read = answers.read ? await answers.read(asked) : { sale: offer, offer: null, name: null };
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
      <SocialViewerProvider signedIn callsign="buyer" getAccessToken={async () => "token"}><ToastRoute show={(...message) => { told.push(message); }}><LiveCoinPromotions coin={{ key, symbol: "X69", iconUrl: null, coinType: key, quoteSymbol: "SUI", listed: false }} /></ToastRoute></SocialViewerProvider>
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
  const sold = () => buttons().find((item) => host.contains(item) && item.textContent?.includes("50 SUI"));
  const open = async () => {
    const offered = await waitFor(sold, "the name offer");
    await act(() => offered.click());
    await field();
  };
  const closed = () => waitFor(() => document.querySelector("input") === null || null, "the form to close");
  await open();
  return {
    calls, reads, told, blocked, press, pressBlocked, field, open, closed, sold,
    /** The page reads this coin or name again, as it does by itself after a while. */
    readAgain: (asked: string) => client.invalidateQueries({ queryKey: ["coin-name", asked] }),
    close: async () => {
      await act(() => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      await closed();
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

test("a name's payment without an answer stays in reach, and is only ever checked", async (t) => {
  const bought = Promise.withResolvers<Response>();
  let settle = () => refused("payment_pending");
  let owner: CoinNameRead["name"] = null;
  let onSale = true;
  const { calls, press, field, type, close, open, readAgain } = await nameForm(t, {
    buy: () => bought.promise,
    settle: () => settle(),
    read: (asked) => ({ sale: onSale ? offer : null, offer: null, name: asked === "x69army" ? owner : null }),
  });
  await type("x69army");
  await press("Pay 50 SUI");
  await waitFor(() => calls.length === 1 || null, "the order");
  // The form closes, the sale closes, and only then the server answers.
  await close();
  onSale = false;
  await readAgain(key);
  await act(() => bought.resolve(Response.json({ ...order, name: "x69army", state: "held" })));
  await open();
  const { value, readOnly } = await field();
  assert.deepEqual([value, readOnly], ["x69army", true], "the name that may be paid for stays as it is");
  // The name has an owner by now: this buyer, as it may turn out.
  owner = { name: "x69army", coin_key: key, ends_at_ms: Date.now() + 1e9 };
  await readAgain("x69army");
  await press("Check payment");
  owner = null;
  onSale = true;
  await readAgain("x69army");
  await readAgain(key);
  settle = () => Response.json({ ...order, name: "x69army", state: "expired" });
  await doubleTap(t, () => press("Check payment"), () => press("Try again"));
  assert.deepEqual(calls, ["buy", order.order_id, order.order_id], "the second tap of a double tap never pays");
});

// Astra, 2026-12-31: Pay took whatever wallet the read at the press named.
test("a name is never paid from a wallet the page did not show", async (t) => {
  let payer = wallet;
  let clock = performance.now();
  const form = await nameForm(t, { buy: () => refused("name_taken"), payer: () => payer });
  await form.blocked("Pay 50 SUI");
  payer = `0x${"b".repeat(64)}`;
  await form.press("Pay 50 SUI");
  await form.blocked("Try again");
  assert.match(document.body.textContent!, /Your wallet changed, and nothing was paid/);
  assert.deepEqual(form.calls, []);
  // Past the half second in which a button that just came back ignores a second tap.
  t.mock.method(performance, "now", () => clock);
  clock += 60_000;
  await form.press("Try again");
  await waitFor(() => form.calls.length === 1 || null, "the order, now that the page shows that wallet");
});

test("a name form whose sale closed stays off until a read says otherwise", async (t) => {
  let answer: () => CoinNameRead | null | Promise<CoinNameRead> = () => ({ sale: offer, offer: null, name: null });
  const { calls, reads, press, pressBlocked, blocked, type, close, open, sold, readAgain } = await nameForm(t, {
    buy: () => refused("closed"),
    read: (asked) => asked === key ? answer() : { sale: offer, offer: null, name: null },
  });
  t.after(() => onlineManager.setOnline(true));
  // A read that began before the refusal still brings the old offer.
  const older = Promise.withResolvers<CoinNameRead>();
  answer = () => older.promise;
  const asked = reads.length;
  void readAgain(key);
  await waitFor(() => reads.length > asked || null, "the older read");
  await press("Pay 50 SUI");
  await blocked("Names aren’t on sale");
  await act(() => older.resolve({ sale: offer, offer: null, name: null }));
  await blocked("Names aren’t on sale");
  onlineManager.setOnline(false);
  await pressBlocked("Names aren’t on sale");
  await blocked("Names aren’t on sale");
  answer = () => null;
  await act(() => onlineManager.setOnline(true));
  for (const next of [() => null, () => ({ sale: null, offer: null, name: null })]) {
    answer = next;
    const asked = reads.length;
    await pressBlocked("Names aren’t on sale");
    await waitFor(() => reads.slice(asked).includes(key) || null, "the offer read again");
    await blocked("Names aren’t on sale");
  }
  await type("x69army");
  await blocked("Names aren’t on sale");
  await close();
  assert.equal(sold(), undefined);
  assert.deepEqual(calls, ["buy"]);
  // A later read finds names on sale again.
  answer = () => ({ sale: offer, offer: null, name: null });
  await readAgain(key);
  await open();
  await press("Pay 50 SUI");
});

test("the form keeps the price being paid until that payment ends, and only then shows a new one", async (t) => {
  let now = offer;
  const answer = Promise.withResolvers<Response>();
  const { press, blocked, readAgain } = await nameForm(t, {
    buy: () => answer.promise,
    settle: () => Response.json({ ...order, state: "expired" }),
    read: () => ({ sale: now, offer: null, name: null }),
  });
  const terms = () => document.querySelector("form p:not([role])")!.textContent;
  await press("Pay 50 SUI");
  now = { ...offer, price_mist: "60000000000" };
  await readAgain(key);
  await waitFor(() => document.body.textContent!.includes("60 SUI") || null, "the new price on the card");
  assert.match(terms()!, /^50 SUI for one year/);
  await act(() => answer.resolve(Response.json({ ...order, state: "held" })));
  await blocked("Check payment");
  assert.match(terms()!, /^50 SUI for one year/, "it may still be paid at this price");
  await press("Check payment");
  await blocked("Try again");
  assert.match(terms()!, /^60 SUI for one year/);
});

const landed = Response.json.bind(null, { ...order, digest: "9".repeat(44), state: "paid", started_at_ms: Date.now(), ends_at_ms: Date.now() + 1e9 });

/** A payment sent while names were on sale, and checked once they no longer were. */
async function settledLate(t: TestContext, settle: () => Response) {
  let onSale = true;
  const form = await nameForm(t, {
    buy: () => Response.json({ ...order, state: "held" }),
    settle,
    read: () => ({ sale: onSale ? offer : null, offer: null, name: null }),
  });
  await form.press("Pay 50 SUI");
  onSale = false;
  await form.readAgain(key);
  await form.press("Check payment");
  return form;
}

test("a refund owed once the sale has closed is told in the form, which sells no other name", async (t) => {
  const { told, blocked, close, sold } = await settledLate(t, () => refused("paid_name_taken"));
  await blocked("Names aren’t on sale");
  assert.match(document.body.textContent!, /We’ll refund you/);
  assert.deepEqual(told, []);
  await close();
  assert.equal(sold(), undefined);
});

test("a confirmed name closes its window, and the corner message has the payment and the link to share", async (t) => {
  const writes = recordClipboardWrites(t);
  const { told, closed, sold } = await settledLate(t, landed);
  await closed();
  assert.equal(sold(), undefined);
  const [title, options] = told[0]!;
  assert.deepEqual([told.length, title, options?.transaction, options?.also?.label], [1, "You own x69", { digest: "9".repeat(44), status: "confirmed" }, "Copy link"]);
  await act(async () => options!.also!.onClick());
  assert.match(writes[0] ?? "", /\/coin\/x69$/);
  assert.equal(told[1]?.[0], "Copied coin link");
});

test("an open page's next read of a live name is an hour away, also after one that failed, and a coin without a name has none", async (t) => {
  const named = (left: number): CoinNameRead => ({ sale: null, offer: null, name: { name: "x69", coin_key: key, ends_at_ms: Date.now() + left } });
  let answer: CoinNameRead | null = named(1e10);
  t.mock.method(globalThis, "fetch", async () => answer ? Response.json(answer) : Response.json({ error: { code: "service_unavailable" } }, { status: 503 }));
  let live: string | undefined;
  function Page() {
    live = useCoinNameRead(key).live?.name;
    return null;
  }
  const client = createTestQueryClient();
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(() => root.unmount()); client.clear(); });
  await act(async () => root.render(withQueryClient(client, <Page />)));
  await waitFor(() => live, "the name");
  /** How long the page waits after reading `next`. */
  const read = async (next: CoinNameRead | null) => {
    answer = next;
    await act(() => client.invalidateQueries({ queryKey: ["coin-name", key] }));
    const query = client.getQueryCache().find({ queryKey: ["coin-name", key] })!;
    const { refetchInterval } = query.observers[0]!.options;
    return typeof refetchInterval === "function" ? refetchInterval(query) : refetchInterval;
  };
  assert.equal(await read(named(1e10)), 3_600_000);
  assert.equal(await read(null), 3_600_000, "a failed read keeps the wait");
  assert.equal(live, "x69");
  assert.equal(await read({ sale: null, offer: null, name: null }), false, "an operator took it back");
  await waitFor(() => live === undefined || null, "the name to leave");
});

test("a bought name stays when a read from before the purchase answers after it", async (t) => {
  let answer: () => CoinNameRead | Promise<CoinNameRead> = () => ({ sale: offer, offer: null, name: null });
  const { reads, press, readAgain, closed } = await nameForm(t, {
    buy: () => Response.json({ ...order, state: "held" }),
    settle: landed,
    read: (asked) => asked === key ? answer() : { sale: offer, offer: null, name: null },
  });
  await press("Pay 50 SUI");
  const older = Promise.withResolvers<CoinNameRead>();
  answer = () => older.promise;
  const asked = reads.length;
  void readAgain(key);
  await waitFor(() => reads.length > asked || null, "the older read");
  await press("Check payment");
  await closed();
  await act(() => older.resolve({ sale: offer, offer: null, name: null }));
  assert.match(document.body.textContent!, /Coin name until/);
});

test("the second tap of a double tap on a refusal never pays, and a real press does", async (t) => {
  let suiAtoms = "0";
  const { calls, reads, press, pressBlocked, blocked, type } = await nameForm(t, { buy: () => refused("cannot_pay"), suiAtoms: () => suiAtoms });
  await press("Pay 50 SUI");
  await blocked("Not enough SUI");
  await type("x69army");
  await waitFor(() => reads.includes("x69army") || null, "the new name checked");
  suiAtoms = offer.price_mist;
  await doubleTap(t, () => pressBlocked("Not enough SUI"), () => press("Pay 50 SUI"));
  assert.deepEqual(calls, ["buy"], "the press that brought Pay back does not pay too");
  await press("Pay 50 SUI");
  await waitFor(() => calls.length === 2 || null, "a real press");
});

test("the coin page copies the short link of a bought name", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (!String(input).includes("/api/launchpad/coin-names/")) return Response.json({ ends_at_ms: null, offer: null });
    return Response.json({ sale: offer, offer: null, name: { name: "x69", coin_key: key, ends_at_ms: Date.now() + 86_400_000 } });
  });
  const writes = recordClipboardWrites(t);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); host.remove(); });
  let link: string | null = null;
  function Page() {
    const coin = { key, symbol: "X69", iconUrl: null, coinType: key, quoteSymbol: "SUI", listed: true };
    link = useBoughtName(coin);
    return <><LiveCoinName coin={coin} /><CoinPromoteLink coin={coin} /></>;
  }
  const copy = () => host.querySelector<HTMLButtonElement>('button[aria-label="x69. Copy coin link"]');
  await act(async () => { root.render(withQueryClient(createTestQueryClient(), <Page />)); });

  const button = await waitFor(copy, "the bought name");
  // The link reads the name by itself, so the page around it can hear it a moment later.
  await waitFor(() => link === "x69" || null, "the page's own name");
  await act(async () => button.click());
  assert.match(writes[0] ?? "", /\/coin\/x69$/);
});
