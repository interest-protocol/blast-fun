import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";

/* A signed-in wallet with an address, so the provider has balances to read at all. */
const walletUrl = `data:text/javascript,${encodeURIComponent("export const useCoinTradeWallet = () => ({ signedIn: true, pending: false, identity: 'wallet-1', address: '0x1', network: 'testnet', problem: null, retry() {} });")}`;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./CoinTradeSignerProvider" && /\/trade\/CurveTradeProvider\.tsx$/.test(context.parentURL ?? "")) return { shortCircuit: true, url: walletUrl };
  return next(specifier, context);
} });

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LaunchpadSignerSourceProvider } = await import("../transaction/LaunchpadSignerProvider");
const { CurveTradeProvider, useCurveTrade } = await import("./CurveTradeProvider");
const { BALANCE_STALE_MS } = await import("./curve-trade-provider-model");

const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

function Probe() {
  const session = useCurveTrade();
  return <output
    data-read={session.curve.status}
    data-gen={String(session.curveGeneration)}
    data-quote={session.balances === null ? "unknown" : String(session.balances.quote)}
    data-pending={String(session.balancesPending)}
  />;
}

/** A read the test releases by hand, so no assertion depends on how fast the host is. */
function latch() {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = () => resolve(); });
  return { held, release };
}

type Reads = { n: number; fail?: boolean; hold?: ReturnType<typeof latch> };

/** Mounts the provider with a real signer, counting every balance read and able to fail them. */
async function mount(reads: Reads) {
  const fixture = createTradeFixtureChain();
  const signer = fixtureWalletSigner();
  const core = new Proxy(fixture.client.core, { get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver) as unknown;
    if (key !== "getBalance" || typeof value !== "function") return typeof value === "function" ? (value as (...a: never[]) => unknown).bind(target) : value;
    return async (...args: unknown[]) => {
      reads.n += 1;
      if (reads.hold) await reads.hold.held;
      if (reads.fail) throw new Error("network down");
      return (value as (...a: unknown[]) => unknown).apply(target, args);
    };
  } });
  const client = new Proxy(fixture.client, { get(target, key, receiver) { return key === "core" ? core : Reflect.get(target, key, receiver); } });
  const source = { kinds: ["wallet"] as const, current: () => signer, connect: async () => signer };
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(
    <LaunchpadSignerSourceProvider source={source as never}>
      <CurveTradeProvider chain={{ client: client as never, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" }} launchId={TRADE_LAUNCH_ID} report={() => {}}><Probe /></CurveTradeProvider>
    </LaunchpadSignerSourceProvider>,
  ));
  const out = () => container.querySelector("output")!;
  await waitFor(() => out().dataset.pending === "false" && out().dataset.read !== "reading" && out(), "the first read settles", 4_000);
  /* Both events, as a browser sends them on return. */
  const comeBack = async () => {
    await act(async () => {
      dom.document.dispatchEvent(new dom.window.Event("visibilitychange"));
      dom.window.dispatchEvent(new dom.window.Event("focus"));
    });
    await quiet();
  };
  /* One event at a time, so a test can tell which listener did the work. */
  const fire = async (event: "focus" | "visibilitychange") => {
    await act(async () => {
      if (event === "focus") dom.window.dispatchEvent(new dom.window.Event("focus"));
      else dom.document.dispatchEvent(new dom.window.Event("visibilitychange"));
    });
    await quiet();
  };
  /* Settles whatever the event started: either both balances are read and applied, or nothing was
     started at all, which `waitFor` confirms by the count holding still across two turns. */
  async function quiet() {
    const at = reads.n;
    await act(async () => {
      await waitFor(() => (reads.n === at || reads.n >= at + 2) && out().dataset.pending === "false" && out(), "the return settles", 4_000);
    });
  }
  return { out, comeBack, fire, unmount: () => act(() => root.unmount()), container };
}

const stale = () => { skew += BALANCE_STALE_MS; };

test("coming back after a while re-reads the balance exactly once", async () => {
  /* Once, not twice: visibilitychange and focus arrive as a pair, and a read already on its way
     has to count as fresh or the second event starts a second read. */
  const reads: Reads = { n: 0 };
  const page = await mount(reads);
  const before = reads.n;
  stale();
  await page.comeBack();
  assert.equal(reads.n - before, 2, "a return did not read both balances exactly once");
  await page.unmount();
});

test("the balance never goes unknown while it is being re-read", async () => {
  /* The whole rail hangs off this: a null balance turns the balance line into a skeleton, disables
     the percent presets and blinks a correct warning off. Nothing may move on return. */
  const reads: Reads = { n: 0 };
  const page = await mount(reads);
  const held = page.out().dataset.quote;
  assert.notEqual(held, "unknown", "the balance was not read at all");
  stale();
  /* Hold the read open, so "while it is being re-read" is a state the test is sitting in rather
     than a window it is hoping to catch. */
  reads.hold = latch();
  await act(async () => { dom.document.dispatchEvent(new dom.window.Event("visibilitychange")); });
  await act(async () => { await waitFor(() => reads.n >= 1 && true, "the re-read starts", 4_000); });
  assert.equal(page.out().dataset.quote, held, "the balance blanked while it was being re-read");
  assert.equal(page.out().dataset.pending, "false", "the rail said its balance was pending while it had one");
  reads.hold.release();
  reads.hold = undefined;
  await page.unmount();
});

test("a failed re-read keeps the number and leaves the rail working", async () => {
  /* Returning to a tab is when a read is most likely to fail -- a laptop waking, wifi reconnecting.
     A failure must not empty the balance or replace the rail with "Trading couldn't load". */
  const reads: Reads = { n: 0 };
  const page = await mount(reads);
  const held = page.out().dataset.quote;
  reads.fail = true;
  stale();
  await page.comeBack();
  assert.equal(page.out().dataset.quote, held, "a failed re-read discarded a balance it had not disproved");
  assert.notEqual(page.out().dataset.read, "unavailable", "a failed balance re-read took the curve down with it");
  await page.unmount();
});

test("a fresh balance is not re-read", async () => {
  const reads: Reads = { n: 0 };
  const page = await mount(reads);
  const before = reads.n;
  await page.comeBack();
  assert.equal(reads.n, before, "a balance read seconds ago was read again");
  await page.unmount();
});

test("a hidden tab reads nothing", async () => {
  /* visibilitychange fires when the tab goes away too. */
  const reads: Reads = { n: 0 };
  const page = await mount(reads);
  const before = reads.n;
  stale();
  Object.defineProperty(dom.document, "visibilityState", { value: "hidden", configurable: true });
  try {
    await page.comeBack();
    assert.equal(reads.n, before, "a tab being hidden started a read");
  } finally {
    Object.defineProperty(dom.document, "visibilityState", { value: "visible", configurable: true });
  }
  await page.unmount();
});

test("the curve is never re-read, and the listeners go on unmount", async () => {
  /* Balance-only is the whole point: a curve read here would blank the balance, could take the rail
     down on a failed read, and would move the quote. curveGeneration proves it stayed out of it. */
  const reads: Reads = { n: 0 };
  const windowBefore = dom.window.listeners.count();
  const documentBefore = dom.document.listeners.count();
  const page = await mount(reads);
  const generation = page.out().dataset.gen;
  stale();
  await page.comeBack();
  assert.equal(page.out().dataset.gen, generation, "the curve was re-read on return");
  await page.unmount();
  assert.equal(dom.window.listeners.count(), windowBefore, "a focus listener outlived the provider");
  assert.equal(dom.document.listeners.count(), documentBefore, "a visibilitychange listener outlived the provider");
});

test("a click back from a wallet popup re-reads the balance", async () => {
  /* Only `focus` fires when the trader clicks back from a wallet popup or another window --
     `visibilitychange` does not, because the tab was never hidden. Dispatched alone, so deleting
     the focus listener fails here instead of being covered by its neighbour. */
  const reads: Reads = { n: 0 };
  const page = await mount(reads);
  const before = reads.n;
  stale();
  await page.fire("focus");
  assert.equal(reads.n - before, 2, "a click back from a popup did not re-read both balances");
  await page.unmount();
});

test("switching back to the tab re-reads the balance", async () => {
  /* And the other half: `visibilitychange` alone, for a tab the trader switched away from. */
  const reads: Reads = { n: 0 };
  const page = await mount(reads);
  const before = reads.n;
  stale();
  await page.fire("visibilitychange");
  assert.equal(reads.n - before, 2, "switching back to the tab did not re-read both balances");
  await page.unmount();
});
