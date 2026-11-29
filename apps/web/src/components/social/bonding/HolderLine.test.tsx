import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

// The viewer and the portfolio read stand in for the app's: the test sets who is signed in and counts the reads.
const viewer = "export const useSocialViewer = () => globalThis.viewer;";
const queries = `export function portfolioQuery() {
  return { queryKey: ["blast", "me", "portfolio", "holdings"], queryFn: async () => { globalThis.reads += 1; return globalThis.portfolio; } };
}`;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "#web/components/social/SignInGate.tsx" && /\/(bonding\/HolderLine|trade\/held-balance)\.tsx$/.test(context.parentURL ?? "")) {
    return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(viewer)}` };
  }
  if (context.parentURL?.endsWith("/bonding/HolderLine.tsx")) {
    if (specifier === "#web/components/social/SignInGate.tsx") return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(viewer)}` };
    if (specifier === "#web/components/social/queries.ts") return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(queries)}` };
  }
  return next(specifier, context);
} });
const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { invalidateAfter } = await import("#web/lib/query/invalidate.ts");
const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
const { HeldBalanceProvider, usePublishHeldBalance } = await import("#web/components/launchpad/trade/held-balance.tsx");
const { HolderLine } = await import("./HolderLine.tsx");

const COIN = "0x2::nogas::NOGAS";
const world = globalThis as unknown as { viewer: unknown; reads: number; portfolio: unknown };
// TanStack hands a read's answer to React on a zero-delay timer, which a busy machine can run after `act` returns:
// a line that waits on the portfolio read is awaited, not asserted at once.
world.portfolio = {
  wallet_sync: { status: "ready" },
  coins: [{ coin_type: COIN, balance: "10", basis_usd: "1", basis_complete: true, pnl_usd: null, pnl_multiple: null }],
};

// A rail elsewhere on the page (a sale's sits in the shell's aside), reporting the coin in another spelling.
const WALLET = "0xa";
const RAIL_COIN = "0x0000000000000000000000000000000000000000000000000000000000000002::nogas::NOGAS";
function Rail({ atoms, wallet, coin }: Readonly<{ atoms: bigint | null; wallet: string; coin: string | null }>) {
  usePublishHeldBalance(coin, atoms, wallet);
  return null;
}

async function mount(signedIn: boolean, atoms: bigint | null, callsign: string | null = "me") {
  world.viewer = signedIn ? { signedIn, callsign, getAccessToken: async () => "token" } : { signedIn, callsign: null };
  world.reads = 0;
  const client = createTestQueryClient();
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  test.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const render = (next: bigint | null, wallet = WALLET, coin: string | null = RAIL_COIN) => act(async () => root.render(<QueryProvider client={client}><HeldBalanceProvider>
    <ChartMarketCapSupply value={{ atoms: "1000", decimals: 0 }}><HolderLine coinType={COIN} capUsd="1000" /></ChartMarketCapSupply>
    <Rail atoms={next} wallet={wallet} coin={coin} />
  </HeldBalanceProvider></QueryProvider>));
  await render(atoms);
  return { client, container, render };
}

test("a signed-in holder reads the portfolio once per open, and once more after their own trade", async () => {
  const { client, container, render } = await mount(true, 10n);
  assert.equal(world.reads, 1);
  await waitFor(() => /^In at \$100/.test(container.textContent ?? ""), "the portfolio read shows the line", 5_000);
  await render(10n);
  assert.equal(world.reads, 1);
  await act(async () => invalidateAfter(client, { kind: "trade" }));
  assert.equal(world.reads, 2);

  // A sell of all of it: the rail reads nothing held, and the line goes even though the portfolio still lists the coin.
  await render(0n);
  assert.equal(container.textContent, "");
  // The rail stops reading (a phone sheet closes): the sell-all still stands.
  await render(null);
  assert.equal(container.textContent, "");
  assert.equal(world.reads, 2);
});

test("a callsign that arrives after the rail read is the same account", async () => {
  const { container, render } = await mount(true, 10n, null);
  world.viewer = { signedIn: true, callsign: "me", getAccessToken: async () => "token" };
  await render(10n);
  await waitFor(() => /^In at \$100/.test(container.textContent ?? ""), "the portfolio read shows the line", 5_000);
  assert.equal(world.reads, 1);
});

test("another account starts with no balance, so nothing is read for it until its own rail reads", async () => {
  const { container, render } = await mount(true, 10n);
  assert.equal(world.reads, 1);
  world.viewer = { signedIn: true, callsign: "other", getAccessToken: async () => "token" };
  await render(10n);
  assert.equal(container.textContent, "");
  assert.equal(world.reads, 1);
});

test("another wallet starts with no balance, so the line goes until that wallet's own read", async () => {
  const { container, render } = await mount(true, 10n);
  await waitFor(() => /^In at \$100/.test(container.textContent ?? ""), "the portfolio read shows the line", 5_000);
  // The trader switches wallets: the rail's read for the new one is out, and the last wallet's balance does not stand for it.
  await render(null, "0xb");
  assert.equal(container.textContent, "");
  // The same address in its long spelling is the same wallet.
  await render(10n, `0x${"0".repeat(63)}b`);
  assert.match(container.textContent ?? "", /^In at \$100/);
  await render(null, "0xb");
  assert.match(container.textContent ?? "", /^In at \$100/);
});

test("another wallet forgets the last one's balance even while the rail's coin read has failed", async () => {
  const { container, render } = await mount(true, 10n);
  await waitFor(() => /^In at \$100/.test(container.textContent ?? ""), "the portfolio read shows the line", 5_000);
  // The rail's refresh fails, so it names no coin: the same wallet keeps its last read.
  await render(null, WALLET, null);
  assert.match(container.textContent ?? "", /^In at \$100/);
  // A switch to another wallet still clears it.
  await render(null, "0xb", null);
  assert.equal(container.textContent, "");
});

test("nothing is read for a signed-out viewer, a non-holder, or before the rail knows the balance", async () => {
  await mount(false, 10n);
  assert.equal(world.reads, 0);
  const { render } = await mount(true, 0n);
  assert.equal(world.reads, 0);
  await render(null);
  assert.equal(world.reads, 0);
});

test("signing out forgets the balances, so the next account reads nothing before its own rail does", async () => {
  const { container, render } = await mount(true, 10n, null);
  assert.equal(world.reads, 1);
  world.viewer = { signedIn: false, callsign: null };
  await render(10n);
  // Another account signs in on a wallet session; its callsign is still loading.
  world.viewer = { signedIn: true, callsign: null, getAccessToken: async () => "token" };
  await render(10n);
  assert.equal(container.textContent, "");
  assert.equal(world.reads, 1);
});

// The test DOM runs TanStack as on a server, where no interval runs: this asks the read's own interval rule.
test("a wallet still syncing or delayed is read again until it is ready, and a ready one is not polled", async (t) => {
  const ready = world.portfolio;
  world.portfolio = { ...(ready as object), wallet_sync: { status: "syncing" } };
  t.after(() => { world.portfolio = ready; });
  const { client, container } = await mount(true, 10n);
  assert.equal(world.reads, 1);
  assert.equal(container.textContent, "");
  const query = client.getQueryCache().find({ queryKey: ["blast", "me", "portfolio", "holdings"] })!;
  const interval = () => {
    const every = query.observers[0]!.options.refetchInterval;
    return typeof every === "function" ? every(query) : every;
  };
  const syncing = interval();
  assert.ok(typeof syncing === "number" && syncing >= 3_000 && syncing <= 18_000, `syncing polls within 15 s, got ${syncing}`);
  world.portfolio = ready;
  await act(async () => query.fetch());
  await waitFor(() => /^In at \$100/.test(container.textContent ?? ""), "the ready answer shows the line", 5_000);
  assert.equal(interval(), false, "a ready wallet is not polled");
  // A delayed wallet is read again every 60 s, as the portfolio screen does, and its ready answer brings the line back.
  world.portfolio = { ...(ready as object), wallet_sync: { status: "stale" } };
  await act(async () => query.fetch());
  await waitFor(() => container.textContent === "", "a delayed answer hides the line", 5_000);
  const delayed = interval();
  assert.ok(typeof delayed === "number" && delayed >= 60_000 && delayed <= 72_000, `delayed polls every 60 s, got ${delayed}`);
  world.portfolio = ready;
  await act(async () => query.fetch());
  await waitFor(() => /^In at \$100/.test(container.textContent ?? ""), "the ready answer brings the line back", 5_000);
  assert.equal(interval(), false);
});

test("a switch straight to an account whose callsign is still loading starts with no balance", async () => {
  const { container, render } = await mount(true, 10n);
  assert.equal(world.reads, 1);
  world.viewer = { signedIn: true, callsign: null, getAccessToken: async () => "token" };
  await render(10n);
  assert.equal(container.textContent, "");
  assert.equal(world.reads, 1);
});
