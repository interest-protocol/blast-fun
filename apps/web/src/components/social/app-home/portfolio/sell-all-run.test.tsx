import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { SellAllEnd, SellAllInput } from "../../trade/sell-all-send.ts";
import type { SellAllPick } from "./sell-all-model.ts";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { toast } = await import("sonner");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { ShellPortfolioProvider } = await import("#web/components/social/shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("#web/components/social/shell-portfolio-context-model.ts");
const { usePortfolioSales } = await import("./use-portfolio-sales.tsx");
const { saleKey, unsold } = await import("./portfolio-model");
const { runSellAll } = await import("./sell-all-run.ts");
const { forgetOwnTrades, takeOwnTrade } = await import("../own-trades.ts");

const OWNER = saleKey("account", "signer");
const own = (name: string) => `0xa1::${name}::${name.toUpperCase()}`;
const pick = (name: string): SellAllPick => ({
  coin: { coinType: own(name), symbol: name.toUpperCase(), name, icon: null, presaleId: null, decimals: 9, atoms: "40", balance: "40", usd: 5, verified: false },
  estimate: { status: "priced", out: 100n, minOut: 99n, impactBps: 0, share: null },
});
const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => (toast.textContent ?? "").replace(/\s+/g, " ")).join(" / ");

/** The shell's real queue and toasts, and a sale that ends as `end` says. */
async function press(t: TestContext, end: Partial<SellAllEnd>, given: Readonly<{ sameViewer?: () => boolean; busy?: string; names?: readonly string[]; meanwhile?: (queue: ReturnType<typeof usePortfolioSales>) => void }> = {}) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    forgetOwnTrades();
    // The next page would show these toasts too.
    await act(async () => { toast.dismiss(); root.unmount(); });
  });
  let queue!: ReturnType<typeof usePortfolioSales>;
  function Surface() {
    const current = usePortfolioSales();
    useLayoutEffect(() => { queue = current; });
    return null;
  }
  await act(async () => root.render(<ToastProvider><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Surface /></ShellPortfolioProvider></ToastProvider>));
  queue.bindOwner(OWNER);
  if (given.busy) await act(async () => { queue.reserve(saleKey(OWNER, given.busy!)); });
  const asked: SellAllInput[] = [];
  const sellAll = async (input: SellAllInput): Promise<SellAllEnd> => {
    asked.push(input);
    input.onStep?.({ phase: "selling", more: false, sale: 1, asks: false, sold: 0, walletPays: false });
    given.meanwhile?.(queue);
    return { sold: [], received: 0n, digest: null, kept: new Map(), stopped: null, ...end };
  };
  const source = { address: "signer", owner: OWNER, readAt: 100, slippageBps: 100 };
  let result: Awaited<ReturnType<typeof runSellAll>> = null;
  await act(async () => { result = await runSellAll({ sellAll, queue, source, payout: "sui", picks: (given.names ?? ["one", "two"]).map(pick), sameViewer: given.sameViewer ?? (() => true) }); });
  const left = (name: string) => unsold("40", queue.spent.get(saleKey(OWNER, own(name))));
  return { result: result as Awaited<ReturnType<typeof runSellAll>>, asked, left, busy: (name: string) => queue.busy.has(saleKey(OWNER, own(name))), running: () => queue.manySale };
}

test("what sold leaves the wallet, what stayed can be sold again and the receipt says why it stayed", async (t) => {
  const sale = await press(t, { sold: [own("one")], received: 3_038_000_000_000n, digest: "d".repeat(44), kept: new Map([[own("two"), "price_moved"]]) });
  assert.deepEqual(sale.asked[0]?.coins, ["one", "two"].map((name) => ({ coinType: own(name), symbol: name.toUpperCase(), atoms: "40", minOut: 99n })));
  assert.deepEqual([sale.left("one"), sale.left("two")], ["0", "40"]);
  assert.deepEqual(sale.result, { kept: new Map([[own("two"), "price_moved"]]), stopped: null });
  await waitFor(() => /Sold 1 coin for 3,038 SUI.*TWO kept: price moved/.test(words()), "the receipt");
  await waitFor(() => !sale.busy("one") && !sale.busy("two"), "both coins can be pressed again");
  assert.equal(sale.running(), null);
});

test("a wallet whose own network fees cost more than its dust brought is told so", async (t) => {
  await press(t, { sold: [own("one"), own("two")], received: -20_000_000n, digest: "m".repeat(44) });
  await waitFor(() => /Sold 2 coins.*Network fees cost 0\.02 SUI more than it brought/.test(words()), "the receipt");
  assert.doesNotMatch(words(), /Sold 2 coins for/);
});

test("the live tape leaves a sold coin to the receipt, and shows other people's sales of a coin that stayed", async (t) => {
  await press(t, { sold: [own("one")], received: 1n, digest: "c".repeat(44), kept: new Map([[own("two"), "price_moved"]]) });
  assert.deepEqual(["one", "two"].map((name) => takeOwnTrade(own(name), "sell", `${name}:1`)), [true, false]);
});

test("a sale under way leaves its message to the page that shows it", async (t) => {
  let meanwhile = "unread";
  const sale = await press(t, { sold: [own("one"), own("two")], received: 1n, digest: "i".repeat(44) }, { meanwhile: () => { meanwhile = String(toast.getToasts().length); } });
  assert.equal(meanwhile, "0");
  await waitFor(() => /Sold 2 coins/.test(words()), "the receipt");
  assert.equal(sale.running(), null);
});

test("a sale that sent nothing keeps every coin", async (t) => {
  const stopped = { kind: "cancelled", message: "You said no in your wallet." } as const;
  const sale = await press(t, { stopped });
  assert.deepEqual([sale.left("one"), sale.left("two"), sale.result?.stopped], ["40", "40", stopped]);
  await waitFor(() => /You said no/.test(words()), "why nothing was sold");
});

test("a coin already being sold on its own stays out of the sale", async (t) => {
  const sale = await press(t, { sold: [own("two")], received: 1n, digest: "e".repeat(44) }, { busy: own("one") });
  assert.deepEqual(sale.asked[0]?.coins.map(({ coinType }) => coinType), [own("two")]);
  assert.deepEqual(sale.result?.kept, new Map([[own("one"), "try_again"]]));
  assert.ok(sale.busy("one"), "its own sale still holds it");
});

test("another account that signed in meanwhile sees nothing of the sale", async (t) => {
  const sale = await press(t, { sold: [own("one"), own("two")], received: 1n, digest: "f".repeat(44) }, { sameViewer: () => false });
  assert.equal(sale.result, null);
  assert.deepEqual(toast.getToasts(), []);
});

test("another wallet of the same account still hears what the first transaction sold, and why the rest stayed", async (t) => {
  const stopped = { kind: "failed", message: "Your account changed. Nothing was sent." } as const;
  const sale = await press(t, { sold: [own("one")], received: 3_000_000_000n, digest: "a".repeat(44), stopped }, { meanwhile: (queue) => { queue.bindOwner(saleKey("account", "other")); } });
  await waitFor(() => /Sold 1 coin for 3 SUI/.test(words()), "the receipt");
  assert.deepEqual(sale.result?.stopped, { ...stopped, message: "1 coin sold. The other one: Your account changed. Nothing was sent." });
});

test("a second transaction still on its way names its own coins, apart from the ones that were kept", async (t) => {
  await press(t, { sold: [own("one")], received: 3_000_000_000n, digest: "b".repeat(44), kept: new Map([[own("three"), "price_moved"]]), stopped: { kind: "unsettled", coins: [own("two")], digest: "k".repeat(44), check: () => new Promise(() => undefined) } }, { names: ["one", "two", "three"] });
  await waitFor(() => /Sold 1 coin for 3 SUI/.test(words()), "the receipt");
  assert.match(words(), /1 more on the way, THREE kept: price moved/);
});

test("a second transaction that lands late joins the receipt of the first", async (t) => {
  await press(t, { sold: [own("one")], received: 3_000_000_000n, digest: "m".repeat(44), stopped: { kind: "unsettled", coins: [own("two")], digest: "n".repeat(44), check: async () => "confirmed" } });
  await waitFor(() => /Sold 2 coins/.test(words()), "one receipt for both");
});

test("a second transaction that fails late has its own message, and what the first sold keeps its receipt", async (t) => {
  await press(t, { sold: [own("one")], received: 3_000_000_000n, digest: "p".repeat(44), stopped: { kind: "unsettled", coins: [own("two")], digest: "q".repeat(44), check: async () => "failed" } });
  await waitFor(() => /failed on Sui/.test(words()), "how the second ended");
  assert.match(words(), /Sold 1 coin for 3 SUI/);
});

for (const [ended, said] of [["confirmed", /Sold 2 coins/], ["failed", /failed on Sui. You still have your coins/], ["gone", /2 coins: Couldn’t check the trade. See your activity/]] as const) {
  test(`a sale Sui had not shown yet says so, and later how it ended: ${ended}`, async (t) => {
    const digest = { confirmed: "h", failed: "g", gone: "j" }[ended].repeat(44);
    const sale = await press(t, { stopped: { kind: "unsettled", coins: [own("one"), own("two")], digest, check: async () => ended } });
    assert.equal(sale.result?.stopped?.kind, "unsettled");
    await waitFor(() => /Selling 2 coins/.test(words()), "the sale on its way");
    await waitFor(() => said.test(words()) && !words().includes("Selling"), "its end, in the place of the wait");
  });
}
