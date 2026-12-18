import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

// The viewer and the position read stand in for the app's: the test sets who is signed in and counts the reads.
// The position names the active wallet with the balance the index holds for it (\`indexed\`, else the account's).
const viewer = "export const useSocialViewer = () => globalThis.viewer;";
const queries = `export { walletIdentityQuery, walletIdentityScope } from ${JSON.stringify(new URL("../queries.ts", import.meta.url).href)};
export function portfolioPositionQuery(token, wallet, coin) {
  return { queryKey: ["blast", "me", "portfolio", "position", wallet, coin], queryFn: async () => {
    globalThis.reads += 1;
    const { indexed, owner, others = [], ...position } = globalThis.pnl;
    return { coin_type: coin, wallets: [{ address: owner ?? wallet, balance: indexed ?? position.balance }, ...others], ...position };
  } };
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
const { createTestQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { invalidateAfter } = await import("#web/lib/query/invalidate.ts");
const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
const { HeldBalanceProvider, usePublishHeldBalance } = await import("#web/components/launchpad/trade/held-balance.tsx");
const { HolderLine } = await import("./HolderLine.tsx");
const { formatHolding } = await import("#web/components/blast-ui/blocks/coin/holder-line.ts");

const COIN = "0x2::nogas::NOGAS";
const world = globalThis as unknown as { viewer: unknown; reads: number; pnl: unknown };
// TanStack hands a read's answer to React on a zero-delay timer, which a busy machine can run after `act` returns:
// a line that waits on the position read is awaited, not asserted at once.
const held = (basis: string | null = "1", extra: object = {}) =>
  ({ wallet_sync: { status: "ready" }, balance: "10", basis_usd: basis, basis_complete: basis !== null, pnl_usd: null, pnl_multiple: null, ...extra });
world.pnl = held();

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

test("a signed-in holder reads its PnL once per open, and once more after their own trade", async () => {
  const { client, container, render } = await mount(true, 10n);
  assert.equal(world.reads, 1);
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the PnL read shows the line", 5_000);
  await render(10n);
  assert.equal(world.reads, 1);
  await act(async () => invalidateAfter(client, { kind: "trade" }));
  assert.equal(world.reads, 2);

  // A sell of all of it: the rail reads nothing held, and the line goes even though the PnL still lists the coin.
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
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the PnL read shows the line", 5_000);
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
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the PnL read shows the line", 5_000);
  // The trader switches wallets: the rail's read for the new one is out, and the last wallet's balance does not stand for it.
  await render(null, "0xb");
  assert.equal(container.textContent, "");
  const ready = world.pnl;
  try {
    world.pnl = held("2");
    await render(10n, `0x${"0".repeat(63)}b`);
    await waitFor(() => /^Your position Entry at current supply \$200/.test(container.textContent ?? ""), "the other wallet has its own cost");
    await render(null, "0xb");
    assert.match(container.textContent ?? "", /^Your position Entry at current supply \$200/);
    assert.equal(world.reads, 2);
  } finally {
    world.pnl = ready;
  }
});

test("another wallet forgets the last one's balance even while the rail's coin read has failed", async () => {
  const { container, render } = await mount(true, 10n);
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the PnL read shows the line", 5_000);
  // The rail's refresh fails, so it names no coin: the same wallet keeps its last read.
  await render(null, WALLET, null);
  assert.match(container.textContent ?? "", /^Your position Entry at current supply \$100/);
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
  const ready = world.pnl;
  world.pnl = { ...(ready as object), wallet_sync: { status: "syncing" } };
  t.after(() => { world.pnl = ready; });
  const { client, container } = await mount(true, 10n);
  assert.equal(world.reads, 1);
  assert.equal(container.textContent, "");
  const query = client.getQueryCache().find({ queryKey: ["blast", "me", "portfolio", "position", `0x${"0".repeat(63)}a`, RAIL_COIN] })!;
  const interval = () => {
    const every = query.observers[0]!.options.refetchInterval;
    return typeof every === "function" ? every(query) : every;
  };
  const syncing = interval();
  assert.ok(typeof syncing === "number" && syncing >= 3_000 && syncing <= 18_000, `syncing polls within 15 s, got ${syncing}`);
  world.pnl = ready;
  await act(async () => query.fetch());
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the ready answer shows the line", 5_000);
  assert.equal(interval(), false, "a ready wallet is not polled");
  // A delayed wallet is read again every 60 s, as the portfolio screen does, and its ready answer brings the line back.
  world.pnl = { ...(ready as object), wallet_sync: { status: "stale" } };
  await act(async () => query.fetch());
  await waitFor(() => container.textContent === "", "a delayed answer hides the line", 5_000);
  const delayed = interval();
  assert.ok(typeof delayed === "number" && delayed >= 60_000 && delayed <= 72_000, `delayed polls every 60 s, got ${delayed}`);
  world.pnl = ready;
  await act(async () => query.fetch());
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the ready answer brings the line back", 5_000);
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

test("a phone coin page shows private PnL to current holders with the trade sheet closed", async (t) => {
  const matchMedia = dom.window.matchMedia.bind(dom.window);
  t.mock.method(dom.window, "matchMedia", (media: string) => ({ ...matchMedia(media), matches: media === SHELL_PHONE_QUERY }));
  const address = `0x${"0".repeat(63)}a`;
  const secondCoin = `${RAIL_COIN.split("::")[0]}::curve::COIN`;
  const previousPnl = world.pnl;
  world.pnl = held();
  t.after(() => { world.pnl = previousPnl; });
  world.viewer = { signedIn: true, callsign: "phone", getAccessToken: async () => "token" };
  world.reads = 0;
  let atoms = "0";
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(input), dom.window.location.origin);
    assert.equal(pathname, "/api/social/me/wallet");
    if (searchParams.get("identity") === "1") return Response.json({ address, signer: "wallet", fee: "sponsored", as_of_ms: 1, coins: null });
    const coin = searchParams.get("balance_coin");
    assert.ok(coin === RAIL_COIN || coin === secondCoin);
    return Response.json({ address, coin_type: coin, atoms: coin === secondCoin ? atoms : "10", as_of_ms: 1 });
  });
  const client = createTestQueryClient();
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const open = (coin: string, tradeSheetOpen = false) => act(async () => {
    root.render(<QueryProvider client={client}><HeldBalanceProvider>
      <ChartMarketCapSupply value={{ atoms: "1000", decimals: 0 }}><HolderLine coinType={coin} capUsd="1000" /></ChartMarketCapSupply>
      {tradeSheetOpen && <Rail wallet={address} coin={coin} atoms={0n} />}
    </HeldBalanceProvider></QueryProvider>);
  });
  await open(secondCoin);
  await act(async () => settleQueries(client));
  assert.equal(container.textContent, "");
  assert.equal(world.reads, 0);

  await open(COIN);
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the phone holder's line appears with no trade rail", 5_000);
  assert.equal(world.reads, 1);
  await open(secondCoin, true);
  await open(secondCoin);
  await act(async () => settleQueries(client));
  assert.equal(container.textContent, "");
  atoms = "10";
  await act(async () => invalidateAfter(client, { kind: "balances" }));
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the line appears for the second coin after a deposit with the trade sheet closed", 5_000);
});

test("an exited or partially indexed position never stands for the balance on the rail", async () => {
  const { container, render } = await mount(true, 10n);
  await waitFor(() => !!container.textContent?.includes("Your position"), "initial holding");
  await render(12n);
  assert.equal(container.textContent, "");
  await render(0n);
  assert.equal(container.textContent, "");
});

test("even a matching balance cannot substitute another wallet's figures", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  world.pnl = { ...(before as object), owner: `0x${"0".repeat(63)}b` };
  const { client, container } = await mount(true, 10n);
  await act(async () => settleQueries(client));
  assert.equal(world.reads, 1);
  assert.equal(container.textContent, "");
});

test("the line is the account's position: every wallet's tokens, and a transfer's unknown cost said as such", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  // The active wallet holds 10 of the account's 30; the other 20 sit in a second wallet.
  world.pnl = held("3", { balance: "30", indexed: "10", others: [{ address: `0x${"0".repeat(63)}c`, balance: "20" }] });
  const { container } = await mount(true, 10n);
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the account's average entry", 5_000);
  world.pnl = held(null, { basis_unavailable_reason: "transfer_in" });
  const transferred = await mount(true, 10n);
  await waitFor(() => transferred.container.textContent === "You hold $10 · Cost unknown for tokens received by transfer", "the transfer's copy", 5_000);
  // An incomplete basis is never priced as an entry, even with its known part.
  world.pnl = held("1", { basis_complete: false });
  const partial = await mount(true, 10n);
  await waitFor(() => partial.container.textContent === "You hold $10 · Cost unavailable", "no entry from a partial basis", 5_000);
});

test("the card's balance names how many wallets hold the coin when more than one does", () => {
  const units = { symbol: "JOEY", memeDecimals: 0 };
  assert.equal(formatHolding(6_030_000n, units, 1), "6.03M JOEY");
  assert.equal(formatHolding(6_030_000n, units, 2), "6.03M JOEY · 2 wallets");
  assert.equal(formatHolding(6_030_000n, null, 2), null);
});
