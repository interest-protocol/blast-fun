import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { SellJob } from "./use-portfolio-sales.tsx";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { ShellPortfolioProvider } = await import("#web/components/social/shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("#web/components/social/shell-portfolio-context-model.ts");
const { usePortfolioSales } = await import("./use-portfolio-sales.tsx");
const { saleKey, unsold } = await import("./portfolio-model");

test("a sale nobody can say the end of stays reserved and followed, and a press after two minutes shows the coin's own form", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(() => act(() => root.unmount()));
  let queue: ReturnType<typeof usePortfolioSales>;
  function Surface() {
    const current = usePortfolioSales();
    useLayoutEffect(() => { queue = current; });
    return null;
  }
  await act(() => root.render(<ToastProvider><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Surface /></ShellPortfolioProvider></ToastProvider>));
  const owner = saleKey("account", "signer");
  const key = saleKey(owner, "coin");
  const shown: string[] = [];
  const job: SellJob = {
    owner, isCurrentViewer: () => true, key: "coin", coin: { coin_type: `0x${"1".repeat(64)}::k::K`, symbol: "KSTL", decimals: 0, icon_url: null },
    atoms: 20n, from: "50", readAt: 100, payout: "usdc", slippageBps: 100, show: (how) => { shown.push(how); }, toast: "stuck",
  };
  let now: "pending" | "confirmed" = "pending";
  await act(() => queue!.onSettled(job, { kind: "ok", sent: true, digest: "lost", recheck: async () => now }));
  const press = () => act(async () => { assert.ok(queue!.reserve(key)); await queue!.recheckPendingSale(key, () => true, queue!.pendingSale(key)!); });
  const open = () => [...document.querySelectorAll("a")].find((link) => link.textContent!.includes("Open KSTL"));
  t.mock.timers.setTime(Date.now() + 119_000);
  await press();
  await waitFor(() => !queue!.busy.has(key), "the button is free");
  assert.equal(open(), undefined, "it may only be slow");
  for (const later of [2_000, 20 * 60_000, -9 * 60 * 60_000]) {
    t.mock.timers.setTime(Date.now() + later);
    await press();
    assert.ok(queue!.pendingSale(key), "however late, one tap never lets a second sale go");
    assert.equal(unsold("50", queue!.spent.get(key)), "30");
    await waitFor(() => document.body.textContent!.includes("Your last sale may still go through. Open the coin to check it."), "it says so");
    await waitFor(() => !queue!.busy.has(key), "the button is free");
  }
  assert.ok(open()!.getAttribute("href")!.length > 1);
  now = "confirmed";
  await waitFor(() => queue!.pendingSale(key) === undefined, "and it is still followed", 8_000);
  await waitFor(() => shown.at(-1) === "confirmed", "its end is told");
});

test("a drawer sale stays reserved across Profile navigation until settlement", async () => {
  const root = createRoot(document.createElement("div"));
  let queue: ReturnType<typeof usePortfolioSales>;
  function Surface() {
    const current = usePortfolioSales();
    useLayoutEffect(() => { queue = current; });
    return null;
  }
  const route = (page: string) => act(() => root.render(<ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Surface key={page} /></ShellPortfolioProvider>));
  const owner = saleKey("account", "signer");
  const key = saleKey(owner, "coin");
  try {
    await route("header");
    const drawer = queue!;
    const closeHeader = drawer.bindOwner(owner);
    const closePage = drawer.bindOwner(owner);
    closeHeader();
    assert.equal(drawer.isOwner(owner), true);
    const closeOther = drawer.bindOwner("another signer");
    assert.equal(drawer.isOwner(owner), false);
    closeOther();
    assert.equal(drawer.isOwner(owner), true);
    await act(() => { assert.equal(drawer.reserve(key), true); });
    const job: SellJob = {
      owner, isCurrentViewer: () => true, key: "coin",
      coin: { coin_type: "coin", symbol: "K", decimals: 0, icon_url: null },
      atoms: 20n, from: "50", readAt: 100, payout: "usdc", slippageBps: 100, show: () => {}, toast: "press",
    };
    await route("profile");
    assert.equal(queue!.busy.has(key), true);
    assert.equal(queue!.reserve(key), false);
    await act(() => drawer.onSettled(job, { kind: "ok", sent: true, digest: "fixture", recheck: async () => "failed" }));
    await route("header");
    await act(() => queue!.reconcile(owner, [], 101));
    const pending = queue!.pendingSale(key);
    assert.ok(pending);
    assert.equal(unsold("50", queue!.spent.get(key)), "30");
    assert.equal(queue!.pendingSale(saleKey("someone else", "coin")), undefined);
    await act(async () => { await queue!.recheckPendingSale(key, () => true, pending); });
    assert.equal(queue!.pendingSale(key), undefined);
    assert.equal(unsold("50", queue!.spent.get(key)), "50");
    await act(() => queue!.onSettled(job, { kind: "ok", sent: false, digest: "second" }));
    await act(() => queue!.reconcile(owner, [], 99));
    assert.equal(unsold("50", queue!.spent.get(key)), "30");
    await act(() => queue!.reconcile(owner, [], 101));
    assert.equal(unsold("50", queue!.spent.get(key)), "50", "a later deposit of the original amount is fully available");
    await act(() => queue!.onSettled(job, { kind: "ok", sent: true, digest: "third", recheck: async () => "confirmed" }));
    await waitFor(() => queue!.pendingSale(key) === undefined, "a sent sale settles on its own, so the next press sells");
    const shown: string[] = [];
    await act(() => queue!.reconcile(owner, [], 101));
    await act(() => queue!.onSettled({ ...job, show: (how) => { shown.push(how); } }, { kind: "ok", sent: true, digest: "fourth", recheck: async () => "gone" }));
    await waitFor(() => queue!.pendingSale(key) === undefined, "nobody waits for a sale Sui does not know");
    await waitFor(() => shown.length > 0, "its end");
    assert.deepEqual([shown, unsold("50", queue!.spent.get(key))], [["unknown"], "50"], "what the wallet holds can be sold");
    closePage();
    assert.equal(drawer.isOwner(owner), false);
  } finally {
    await act(() => root.unmount());
  }
});

test("a sold coin's button stays busy until the result is on the page, for every way a sale can end", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  let queue!: ReturnType<typeof usePortfolioSales>;
  let atRelease: string | undefined;
  const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => (toast.textContent ?? "").replace(/\s+/g, " ")).join(" / ");
  const owner = saleKey("account", "signer");
  const key = saleKey(owner, "coin");
  function Surface() {
    const current = usePortfolioSales();
    const busy = current.busy.has(key);
    useLayoutEffect(() => { queue = current; });
    useLayoutEffect(() => { if (!busy) atRelease ??= words(); }, [busy]);
    return null;
  }
  await act(async () => root.render(<ToastProvider><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Surface /></ShellPortfolioProvider></ToastProvider>));
  queue.bindOwner(owner);
  const job: SellJob = {
    owner, isCurrentViewer: () => true, key: "coin",
    coin: { coin_type: "coin", symbol: "NOVA", decimals: 9, icon_url: null },
    atoms: 1_180_134_040_434n, from: "5000000000000", readAt: 100, payout: "usdc", slippageBps: 100, show: (...said) => { shown.push(said); }, toast: "press",
  };
  const shown: unknown[][] = [];
  const ends = [
    [{ kind: "ok", sent: false, digest: "b".repeat(44), received: "1.2 USDC" }, /Sold 1,180\.13 NOVA/],
    [{ kind: "failed", message: "Nothing was sent. Try again." }, /NOVA not sold\. Nothing was sent/],
    [{ kind: "cancelled", message: "You said no in your wallet." }, /NOVA not sold\. You said no/],
    [{ kind: "failed", message: "Couldn’t check the trade.", unsure: true }, /NOVA: Couldn’t check the trade/],
    [{ kind: "fallback" }, /NOVA not sold\. Open the coin to sell it/],
  ] as const;
  try {
    for (const [outcome, says] of ends) {
      await act(async () => { assert.equal(queue.reserve(key), true); });
      atRelease = undefined;
      await act(async () => queue.onSettled(job, outcome));
      await waitFor(() => !queue.busy.has(key), "the button lets go");
      assert.match(atRelease ?? "", says);
    }
    assert.deepEqual(shown[0], ["confirmed", undefined, "1.2 USDC"], "the coin says what it brought in");
    let ended = false;
    await act(async () => {
      queue.reserve(key);
      queue.onSettled({ ...job, show: () => { ended = true; } }, { kind: "fallback" });
      assert.equal(queue.reserve(key), true, "the lock itself waits for no message");
    });
    await waitFor(() => ended, "the first sale's message");
    assert.ok(queue.busy.has(key), "the first sale's end leaves a newer sale's button busy");
  } finally {
    await act(async () => root.unmount());
  }
});
