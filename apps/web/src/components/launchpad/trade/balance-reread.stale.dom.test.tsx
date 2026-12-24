import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";

/*
 * A re-read that lands late must not be written.
 *
 * Nothing cancels a read already on its way, and `balancesPending` only covers a new key until that
 * key's own read lands -- so a slow re-read can answer after a newer read and overwrite it with a
 * number the chain has already moved past. Both cases below are routine rather than exotic, because
 * a wallet popup closing fires `focus`, so a re-read is normally in flight while a trade signs.
 */
const wallet: { current: Record<string, unknown> } = { current: { signedIn: true, pending: false, identity: "wallet-A", address: "0xa", network: "testnet", problem: null, retry() {} } };
(globalThis as unknown as { __blastTestWallet: typeof wallet }).__blastTestWallet = wallet;
const walletUrl = `data:text/javascript,${encodeURIComponent("export const useCoinTradeWallet = () => globalThis.__blastTestWallet.current;")}`;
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
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { invalidateAfter, walletBalanceRevision } = await import("#web/lib/query/invalidate.ts");
const { BalancesProvider } = await import("#web/components/social/coins/balances.tsx");

const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

function Probe() {
  const session = useCurveTrade();
  /* A button rather than a captured reference: the test presses it to stand in for the refresh a
     completed trade fires, without reaching into the component from outside. */
  return (
    <>
      <output data-quote={session.balances === null ? "unknown" : String(session.balances.quote)} data-pending={String(session.balancesPending)} data-curve={session.curve.status} data-generation={session.curveGeneration} />
      <ButtonBase data-role="refresh" onClick={() => session.refresh()} />
    </>
  );
}

type Controllers = NonNullable<Parameters<typeof CurveTradeProvider>[0]["controllers"]>;

function latch() {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = () => resolve(); });
  return { held, release };
}

async function mount(controllers?: Controllers) {
  const queries = createTestQueryClient();
  const fixture = createTradeFixtureChain();
  const base = fixtureWalletSigner();
  /* `answer` is captured when the read is SENT, so a held read returns what the chain said then. */
  const state = { value: 100n, hold: null as null | ReturnType<typeof latch>, answered: 0, calls: 0, curveFails: false };
  const core = new Proxy(fixture.client.core, { get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver) as unknown;
    if (typeof value !== "function") return value;
    if (key !== "getBalance") return (...args: unknown[]) => { state.calls += 1; if (state.curveFails) throw new Error("the node is down"); return (value as (...a: unknown[]) => unknown).apply(target, args); };
    return async () => {
      state.calls += 1;
      const answer = state.value;
      const hold = state.hold;
      if (hold) await hold.held;
      state.answered += 1;
      return { balance: { balance: String(answer) } };
    };
  } });
  const client = new Proxy(fixture.client, { get(target, key, receiver) { return key === "core" ? core : Reflect.get(target, key, receiver); } });
  const signer = { current: { ...base, address: "0xa" } as typeof base };
  const source = { kinds: ["wallet"] as const, current: () => signer.current, connect: async () => signer.current };
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const shell = { version: 0, changed: () => void invalidateAfter(queries, { kind: "balances" }) };
  const tree = (open = true) => withQueryClient(queries, <BalancesProvider value={shell}>
    <LaunchpadSignerSourceProvider source={source as never}>
      <CurveTradeProvider chain={{ client: client as never, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" }} launchId={TRADE_LAUNCH_ID} report={() => {}} controllers={controllers} displayBalances={open}><Probe /></CurveTradeProvider>
    </LaunchpadSignerSourceProvider>
  </BalancesProvider>);
  await act(async () => root.render(tree()));
  const out = () => container.querySelector("output")!;
  const refreshButton = () => container.querySelector<HTMLButtonElement>('button[data-role="refresh"]')!;
  const shows = (want: string) => act(async () => { await waitFor(() => out().dataset.pending === "false" && out().dataset.quote === want && out(), `the rail shows ${want}`, 4_000); });
  await shows("100");
  /* Waits for the held read to finish rather than for a fixed time: both coins are read per pass. */
  const finish = async (held: ReturnType<typeof latch>) => {
    const target = state.answered + 2;
    await act(async () => {
      held.release();
      await waitFor(() => state.answered >= target, "the late re-read finishes", 4_000);
    });
  };
  return { queries, state, out, shows, finish, refreshButton, signer, base, rerender: (open = true) => act(async () => root.render(tree(open))), unmount: () => act(() => root.unmount()) };
}

test("a re-read sent before a trade does not undo the spend when it lands after", async () => {
  const page = await mount();
  skew += BALANCE_STALE_MS + 1_000;
  page.state.hold = latch();
  const held = page.state.hold;
  /* The re-read goes out while the chain still says 100. */
  await act(async () => { dom.window.dispatchEvent(new dom.window.Event("focus")); });
  page.state.hold = null;
  page.state.value = 50n;
  /* The trade spends 50 and its completion refreshes, which is a newer read under a newer key. */
  await act(async () => { page.refreshButton().click(); });
  await page.shows("50");
  await page.finish(held);
  assert.equal(page.out().dataset.quote, "50", "a re-read sent before the trade overwrote the spend and showed the old balance");
  await page.unmount();
});

/** Stand-ins for the trade controllers, and the moment one of their trades settles. */
function settling() {
  const heard = new Set<(keys: readonly string[], checkpoint: number | null) => void>();
  const still = { phase: "editing", input: { launchId: TRADE_LAUNCH_ID, direction: "buy", amount: "", slippageBps: 100n }, attempt: 0, notice: null };
  const idle = { getState: () => still, subscribe: () => () => {}, onInvalidate: () => () => {} };
  const buy = { ...idle, onInvalidate: (listener: Parameters<typeof heard.add>[0]) => { heard.add(listener); return () => void heard.delete(listener); } };
  return { controllers: { buy, sell: idle } as never, settle: (checkpoint: number | null = null) => heard.forEach((listener) => listener([], checkpoint)) };
}

test("the trader's own change blanks the balance and reads it once, whether this rail or another screen made it", async () => {
  const { controllers, settle } = settling();
  const page = await mount(controllers);
  const opening = page.state.calls;
  const callsAfter = async (change: () => void, atoms: bigint) => {
    const before = page.state.calls;
    const held = latch();
    page.state.hold = held;
    page.state.value = atoms;
    await act(async () => { change(); await waitFor(() => page.out().dataset.pending === "true", "the old balance goes", 4_000); });
    assert.equal(page.out().dataset.quote, "unknown");
    page.state.hold = null;
    await page.finish(held);
    await page.shows(String(atoms));
    return page.state.calls - before;
  };
  assert.equal(await callsAfter(settle, 50n), opening, "a trade here reads the curve and both balances, as opening the rail did");
  assert.equal(await callsAfter(() => void invalidateAfter(page.queries, { kind: "balances" }), 80n), 2, "a deposit, or a swap in the drawer, reads the two balances and leaves the curve alone");
  await page.unmount();
});

test("a settled trade is announced once, and still is after its dialog has gone", async () => {
  const { controllers, settle } = settling();
  const page = await mount(controllers);
  await act(async () => settle());
  assert.equal(walletBalanceRevision(page.queries), 1);
  await page.unmount();
  settle();
  assert.equal(walletBalanceRevision(page.queries), 2);
});

test("a trade in another panel of the coin, even one that settles after that panel closed, reads this panel's curve again", async () => {
  const { controllers, settle } = settling();
  const page = await mount();
  const dialog = await mount(controllers);
  await dialog.unmount();
  assert.equal(page.out().dataset.generation, "0");
  await act(async () => settle(900));
  await act(async () => { await waitFor(() => page.out().dataset.generation === "1", "the curve is read again", 4_000); });
  await page.unmount();
});

test("a closed dialog keeps its last balance drawn and reads nothing for a trade", async () => {
  const { controllers, settle } = settling();
  const page = await mount(controllers);
  await page.rerender(false);
  const before = page.state.calls;
  await act(async () => settle(901));
  assert.equal(page.state.calls, before);
  assert.deepEqual([page.out().dataset.quote, page.out().dataset.pending], ["100", "false"]);
  await page.unmount();
});

test("a curve read that fails after the trade does not hide the balance read after it", async () => {
  const { controllers, settle } = settling();
  const page = await mount(controllers);
  page.state.curveFails = true;
  page.state.value = 45n;
  await act(async () => settle());
  await page.shows("45");
  assert.equal(page.out().dataset.curve, "unavailable");
  await page.unmount();
});

test("a re-read sent for one wallet is not written to another", async () => {
  const page = await mount();
  skew += BALANCE_STALE_MS + 1_000;
  page.state.hold = latch();
  const held = page.state.hold;
  /* The re-read goes out for wallet A, which holds 100. */
  await act(async () => { dom.window.dispatchEvent(new dom.window.Event("focus")); });
  page.state.hold = null;
  page.state.value = 7n;
  wallet.current = { ...wallet.current, identity: "wallet-B", address: "0xb" };
  page.signer.current = { ...page.base, address: "0xb" };
  await page.rerender();
  await page.shows("7");
  await page.finish(held);
  /* This number is also published as the held balance and decides whether the Home swap's button
     is live, so stapling wallet A's balance to wallet B is not only a wrong label. */
  assert.equal(page.out().dataset.quote, "7", "wallet A's re-read was written to wallet B's rail");
  await page.unmount();
});
