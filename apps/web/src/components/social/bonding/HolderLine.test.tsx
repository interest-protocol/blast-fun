import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

// The viewer and the position read stand in for the app's: the test sets who is signed in and counts the reads.
// The position names the active wallet with the balance the index holds for it (\`indexed\`, else the account's),
// unless the test lists the holding wallets itself (\`wallets\`), as the route does: positive balances only.
const viewer = "export const useSocialViewer = () => globalThis.viewer;";
const queries = `export { walletIdentityQuery, walletIdentityScope } from ${JSON.stringify(new URL("../queries.ts", import.meta.url).href)};
import { readPastOwnChange } from ${JSON.stringify(new URL("../../../lib/query/invalidate.ts", import.meta.url).href)};
export function portfolioPositionQuery(token, wallet, coin) {
  return { queryKey: ["blast", "me", "portfolio", "position", wallet, coin], queryFn: ({ client }) => readPastOwnChange(client, async () => {
    globalThis.reads += 1;
    const answer = globalThis.pnl instanceof Promise ? await globalThis.pnl : globalThis.pnl;
    if (answer instanceof Error) throw answer;
    const { indexed, owner, others = [], wallets, ...position } = answer;
    return { coin_type: coin, wallets: wallets ?? [{ address: owner ?? wallet, balance: indexed ?? position.balance }, ...others], ...position };
  }) };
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
const { QueryTransientError } = await import("#web/lib/query/client.ts");
const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
const { HeldBalanceProvider, usePublishHeldBalance } = await import("#web/components/launchpad/trade/held-balance.tsx");
const { HolderLine } = await import("./HolderLine.tsx");
const { CoinPositionProvider, CoinPositionSlot } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");
const { formatHolding } = await import("#web/components/blast-ui/blocks/coin/holder-line.ts");
type PositionUnits = NonNullable<Parameters<typeof formatHolding>[1]>;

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

async function mount(signedIn: boolean, atoms: bigint | null, callsign: string | null = "me", units: PositionUnits | null = null) {
  world.viewer = signedIn ? { signedIn, callsign, getAccessToken: async () => "token" } : { signedIn, callsign: null };
  world.reads = 0;
  const client = createTestQueryClient();
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  test.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  // With units the line renders as the page's position card, which names the balance.
  const line = (capUsd: string | null) => <ChartMarketCapSupply value={{ atoms: "1000", decimals: 0 }}><HolderLine coinType={COIN} capUsd={capUsd} units={units} /></ChartMarketCapSupply>;
  const placed = (capUsd: string | null) => units ? <CoinPositionProvider><CoinPositionSlot />{line(capUsd)}</CoinPositionProvider> : line(capUsd);
  const render = (next: bigint | null, wallet = WALLET, coin: string | null = RAIL_COIN, capUsd: string | null = "1000") => act(async () => root.render(<QueryProvider client={client}><HeldBalanceProvider>
    {placed(capUsd)}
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

test("nothing is read for a signed-out viewer, or before the rail knows the balance", async () => {
  await mount(false, 10n);
  assert.equal(world.reads, 0);
  await mount(true, null);
  assert.equal(world.reads, 0);
});

test("a viewer who holds none in any wallet reads once, sees nothing and is not polled", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  world.pnl = held(null, { balance: "0", wallets: [], wallet_sync: { status: "syncing" } });
  const { client, container } = await mount(true, 0n);
  assert.equal(container.querySelector("[data-holder-line]"), null, "no placeholder while a non-holder's read is out");
  await act(async () => settleQueries(client));
  assert.equal(world.reads, 1);
  assert.equal(container.textContent, "");
  const query = client.getQueryCache().find({ queryKey: ["blast", "me", "portfolio", "position", `0x${"0".repeat(63)}a`, RAIL_COIN] })!;
  const every = query.observers[0]!.options.refetchInterval;
  assert.equal(typeof every === "function" ? every(query) : every, false);
});

test("tokens held only in another linked wallet still show the account's position, once the index agrees the active one holds none", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  const other = `0x${"0".repeat(63)}c`;
  // The position lists only wallets that hold the coin: the active wallet is absent, the other holds all 20.
  const answered = (client: { getQueryCache(): { find(filter: object): { state: { data?: unknown } } | undefined } }) =>
    client.getQueryCache().find({ queryKey: ["blast", "me", "portfolio", "position", `0x${"0".repeat(63)}a`, RAIL_COIN] })?.state.data as { balance: string } | undefined;
  world.pnl = held("2", { balance: "20", wallets: [{ address: other, balance: "20" }], wallet_sync: { status: "syncing" } });
  const syncing = await mount(true, 0n);
  await act(async () => settleQueries(syncing.client));
  assert.equal(world.reads, 1);
  assert.equal(answered(syncing.client)?.balance, "20");
  assert.equal(syncing.container.textContent, "", "hidden while the index catches up");
  world.pnl = held("2", { balance: "20", wallets: [{ address: other, balance: "20" }] });
  const { client, container } = await mount(true, 0n, "me", { symbol: "JOEY", memeDecimals: 0 });
  await waitFor(() => /20 JOEY · in another wallet/.test(container.textContent ?? ""), "the other wallet's position, named as such", 5_000);
  assert.match(container.querySelector("[data-coin-position] dl")?.textContent ?? "", /Entry MC.*\$100/);
  // A lost connection fails the next read: the card stays.
  world.pnl = new QueryTransientError();
  await act(async () => { await client.refetchQueries({ queryKey: ["blast", "me", "portfolio", "position"] }); await settleQueries(client); });
  assert.match(container.textContent ?? "", /20 JOEY · in another wallet/);
  // After the trader's own trade the old position is wrong, so a failed read ends it, and the read is asked again.
  await act(async () => { await invalidateAfter(client, { kind: "trade" }); await settleQueries(client); });
  assert.doesNotMatch(container.textContent ?? "", /20 JOEY/);
  const failed = client.getQueryCache().find({ queryKey: ["blast", "me", "portfolio", "position", `0x${"0".repeat(63)}a`, RAIL_COIN] })!;
  const again = failed.observers[0]!.options.refetchInterval;
  assert.ok(Number(typeof again === "function" ? again(failed) : again) > 0, "a failed read is not the last one");
  // The index still counts tokens in the active wallet that the rail says are gone: hidden.
  world.pnl = held("2", { balance: "20", indexed: "5", others: [{ address: other, balance: "15" }] });
  const lagging = await mount(true, 0n);
  await act(async () => settleQueries(lagging.client));
  assert.equal(world.reads, 1);
  assert.equal(answered(lagging.client)?.balance, "20");
  assert.equal(lagging.container.textContent, "");
  // Switching wallets clears the balance, which cancels the pending retry before it can count in a later test.
  await lagging.render(null, "0xb");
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
  let answer: ((balance: boolean) => Promise<Response | null>) | null = null;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(input), dom.window.location.origin);
    const other = await answer?.(searchParams.has("balance_coin"));
    if (other) return other;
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
  // A zero balance is read once and, with the index still counting tokens in this wallet, shows nothing.
  await open(secondCoin);
  await act(async () => settleQueries(client));
  assert.equal(container.textContent, "");
  assert.equal(world.reads, 1);

  const before = world.reads;
  await open(COIN);
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the phone holder's line appears with no trade rail", 5_000);
  assert.equal(world.reads, before + 1);
  await open(secondCoin, true);
  await open(secondCoin);
  await act(async () => settleQueries(client));
  assert.equal(container.textContent, "");
  atoms = "10";
  await act(async () => invalidateAfter(client, { kind: "balances" }));
  await waitFor(() => /^Your position Entry at current supply \$100/.test(container.textContent ?? ""), "the line appears for the second coin after a deposit with the trade sheet closed", 5_000);

  const line = /^Your position Entry at current supply \$100/;
  const refresh = () => act(async () => { await client.refetchQueries({ type: "active" }); await settleQueries(client); });
  // A lost connection: the refresh hangs, then fails. The line stays through both.
  const { promise, reject } = Promise.withResolvers<never>();
  answer = () => promise;
  const lost = refresh();
  await waitFor(() => client.isFetching() > 0, "the refresh is out");
  assert.match(container.textContent ?? "", line);
  reject(new TypeError("Failed to fetch"));
  await lost;
  assert.match(container.textContent ?? "", line);

  // The trader's own trade makes the kept number wrong: it goes at once and stays away until a read gets through.
  const after = Promise.withResolvers<never>();
  answer = () => after.promise;
  const settled = act(async () => { await invalidateAfter(client, { kind: "trade" }); });
  await waitFor(() => container.textContent === "", "the old number goes while the read after the trade is out", 2_000);
  after.reject(new TypeError("Failed to fetch"));
  await settled;
  assert.equal(container.textContent, "");
  answer = null;
  await refresh();
  assert.match(container.textContent ?? "", line);

  // A refused read ends the number, and a lost connection after it does not bring it back.
  answer = async (balance) => balance ? new Response("", { status: 403 }) : null;
  await refresh();
  assert.equal(container.textContent, "");
  answer = () => promise;
  await refresh();
  assert.equal(container.textContent, "");
  answer = null;
  await refresh();
  assert.match(container.textContent ?? "", line);

  // So does an answer for another wallet.
  answer = async (balance) => balance ? Response.json({ address: `0x${"0".repeat(63)}b`, coin_type: secondCoin, atoms: "20", as_of_ms: 1 }) : null;
  await refresh();
  assert.equal(container.textContent, "");
  answer = () => promise;
  await refresh();
  assert.equal(container.textContent, "");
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
  await waitFor(() => transferred.container.textContent === "You hold $10 · Cost unknown · transferred in", "the transfer's copy", 5_000);
  // An incomplete basis is never priced as an entry, even with its known part.
  world.pnl = held("1", { basis_complete: false });
  const partial = await mount(true, 10n);
  await waitFor(() => partial.container.textContent === "You hold $10 · Cost unavailable", "no entry from a partial basis", 5_000);
});

test("a known cost of $0.00 is said as under a cent, with no dashes for an entry or gain", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  world.pnl = held("0.00");
  const { container } = await mount(true, 10n);
  await waitFor(() => container.textContent === "You hold $10 · Cost <$0.01", "the cost, known to be under a cent", 5_000);
});

test("the card's balance names how many wallets hold the coin when more than one does", () => {
  const units = { symbol: "JOEY", memeDecimals: 0 };
  assert.equal(formatHolding(6_030_000n, units, 1), "6.03M JOEY");
  assert.equal(formatHolding(6_030_000n, units, 2), "6.03M JOEY · 2 wallets");
  assert.equal(formatHolding(6_030_000n, null, 2), null);
  assert.equal(formatHolding(6_030_000n, units, 1, true), "6.03M JOEY · in another wallet");
  assert.equal(formatHolding(6_030_000n, units, 2, true), "6.03M JOEY · 2 wallets");
});

test("the card keeps the cost's place while it is read, and calls it unavailable only once the read says so", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  const units = { symbol: "JOEY", memeDecimals: 0 };
  const card = (container: Element) => container.querySelector("[data-coin-position]");
  // Still syncing: the balance and value are known, the cost is not, and nothing says it is missing.
  world.pnl = held(null, { wallet_sync: { status: "syncing" } });
  const { client, container } = await mount(true, 10n, "me", units);
  await act(async () => settleQueries(client));
  assert.match(container.textContent ?? "", /10 JOEY\$10/);
  assert.equal(card(container)?.querySelectorAll("dd").length, 3, "the three facts keep their place");
  assert.ok(container.querySelector('[aria-busy="true"]'));
  assert.doesNotMatch(container.textContent ?? "", /Cost unavailable/);
  // The cost arrives into the same card.
  const waiting = card(container);
  world.pnl = held("2", { basis_usd_exact: "2" });
  const query = client.getQueryCache().find({ queryKey: ["blast", "me", "portfolio", "position", `0x${"0".repeat(63)}a`, RAIL_COIN] })!;
  await act(async () => query.fetch());
  await waitFor(() => /\+400%/.test(container.textContent ?? ""), "the cost and percent", 5_000);
  // Compared before asserting: a failed `equal` on two DOM nodes diffs the whole page and runs out of memory.
  assert.ok(waiting && card(container) === waiting, "the same card takes the cost, so an open one stays open");
  assert.equal(container.querySelector('[aria-busy="true"]'), null);
  // A finished read with no cost says so, and so does an index that has fallen behind.
  world.pnl = held("2", { wallet_sync: { status: "stale" } });
  const delayed = await mount(true, 10n, "me", units);
  await waitFor(() => /Cost unavailable/.test(delayed.container.textContent ?? ""), "a delayed index", 5_000);
  world.pnl = held(null);
  const unknown = await mount(true, 10n, "me", units);
  await waitFor(() => /Cost unavailable/.test(unknown.container.textContent ?? ""), "a read with no cost", 5_000);
});

test("the trader's own trade takes the old balance off the card but keeps its place, until the rail reads the new one", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  const { client, container, render } = await mount(true, 10n, "me", { symbol: "JOEY", memeDecimals: 0 });
  const card = () => container.querySelector("[data-coin-position]");
  const facts = () => card()?.querySelectorAll("dd").length;
  await waitFor(() => /10 JOEY.*\$100/.test(container.textContent ?? ""), "the card before the trade", 5_000);
  const open = card();
  // The sell of 6 settles: the rail blanks its number while it reads again.
  world.pnl = held("2", { balance: "4", basis_usd_exact: "2" });
  await render(null);
  await act(async () => { await invalidateAfter(client, { kind: "trade" }); await settleQueries(client); });
  assert.doesNotMatch(container.textContent ?? "", /10 JOEY/, "the balance from before the trade");
  assert.equal(facts(), 3, "every figure keeps its place");
  assert.ok(container.querySelector('[aria-busy="true"]'));
  await render(4n);
  await waitFor(() => /4 JOEY\$4\+100%/.test(container.textContent ?? ""), "the balance and cost after the trade", 5_000);
  // Compared before asserting: a failed `equal` on two DOM nodes diffs the whole page and runs out of memory.
  assert.ok(open && card() === open, "it is one card throughout");
});

test("a card keeps its place for as long as its new balance takes", async (t) => {
  const { client, container, render } = await mount(true, 10n, "me", { symbol: "JOEY", memeDecimals: 0 });
  await waitFor(() => /10 JOEY.*\$100/.test(container.textContent ?? ""), "the card before the trade", 5_000);
  await render(null);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => { void invalidateAfter(client, { kind: "trade" }); t.mock.timers.tick(1); });
  await act(async () => { t.mock.timers.tick(60_000); });
  assert.ok(container.querySelector('[data-coin-position] [aria-busy="true"]'), "still waiting");
  assert.doesNotMatch(container.textContent ?? "", /10 JOEY/);
});

test("when the trade panel does not read again, the card reads the balance itself", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  const asked: (string | null)[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    asked.push(new URL(String(input), dom.window.location.origin).searchParams.get("balance_coin"));
    return Response.json({ address: `0x${"0".repeat(63)}a`, coin_type: RAIL_COIN, atoms: "4", as_of_ms: 1 });
  });
  const { client, container, render } = await mount(true, 10n, "me", { symbol: "JOEY", memeDecimals: 0 });
  await waitFor(() => /10 JOEY.*\$100/.test(container.textContent ?? ""), "the card before the trade", 5_000);
  // The ticket is closed when the deposit or the trade lands, so its panel says nothing new.
  world.pnl = held("2", { balance: "4", basis_usd_exact: "2" });
  await render(null);
  await act(async () => { await invalidateAfter(client, { kind: "trade" }); });
  await waitFor(() => /4 JOEY\$4\+100%/.test(container.textContent ?? ""), "the card's own read", 6_000);
  assert.deepEqual(asked, [RAIL_COIN], "one balance, for the wallet the panel named");
});

test("a position kept in the cache from before the trade is read again when the page opens", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  const { client, container, render } = await mount(true, null, "me", { symbol: "JOEY", memeDecimals: 0 });
  world.pnl = held("1", { basis_usd_exact: "1" });
  const kept = { ...held("9"), revision: 0, coin_type: RAIL_COIN, wallets: [{ address: `0x${"0".repeat(63)}a`, balance: "10" }] };
  client.getQueryCache().build(client, { queryKey: ["blast", "me", "portfolio", "position", `0x${"0".repeat(63)}a`, RAIL_COIN], gcTime: 60_000 });
  await act(async () => { await invalidateAfter(client, { kind: "trade" }); });
  // Leaving the page cut the read off and put the old answer back, not marked as old.
  client.setQueryData(["blast", "me", "portfolio", "position", `0x${"0".repeat(63)}a`, RAIL_COIN], kept, { updatedAt: Date.now() - 1_000 });
  await render(10n);
  await waitFor(() => /10 JOEY\$10\+900%/.test(container.textContent ?? ""), "the position read after the trade", 5_000);
  assert.equal(world.reads, 1);
});

const OTHER = { address: `0x${"0".repeat(63)}c`, balance: "20" };
for (const { name, atoms, shown, first } of [
  { name: "tokens only in another wallet", atoms: 0n, shown: /20 JOEY · in another wallet/, first: { balance: "20", wallets: [OTHER] } },
  { name: "tokens in two wallets, sold in this one", atoms: 10n, shown: /30 JOEY/, first: { balance: "30", indexed: "10", others: [OTHER] } },
]) test(`a card keeps its place until the position says what the other wallet holds: ${name}`, async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  world.pnl = held("2", first);
  const { client, container, render } = await mount(true, atoms, "me", { symbol: "JOEY", memeDecimals: 0 });
  await waitFor(() => shown.test(container.textContent ?? ""), "the card before", 5_000);
  const open = container.querySelector("[data-coin-position]");
  const same = () => open !== null && container.querySelector("[data-coin-position]") === open;
  const position = Promise.withResolvers<unknown>();
  world.pnl = position.promise;
  await render(null);
  await act(async () => { void invalidateAfter(client, { kind: "trade" }); });
  assert.ok(same(), "waiting for the balance");
  // For a moment the wallet speaks alone, with nothing to say of the other one.
  await render(4n);
  assert.match(container.textContent ?? "", /4 JOEY/);
  await render(0n, WALLET, RAIL_COIN, null);
  assert.ok(same(), "waiting for the position");
  await act(async () => { position.resolve(held("2", { balance: "20", wallets: [OTHER] })); await settleQueries(client); });
  assert.ok(same(), "waiting for the price");
  await render(0n);
  await waitFor(() => /20 JOEY · in another wallet/.test(container.textContent ?? ""), "it speaks again", 5_000);
  assert.ok(same(), "one card throughout");
});

test("selling one wallet's tokens keeps the card while another wallet holds some, however late the index; none in any ends it", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  world.pnl = held("2", { balance: "30", indexed: "10", others: [OTHER] });
  const { client, container, render } = await mount(true, 10n, "me", { symbol: "JOEY", memeDecimals: 0 });
  await waitFor(() => /30 JOEY/.test(container.textContent ?? ""), "the card before", 5_000);
  const open = container.querySelector("[data-coin-position]");
  const same = () => open !== null && container.querySelector("[data-coin-position]") === open;
  const query = () => client.getQueryCache().find({ queryKey: ["blast", "me", "portfolio", "position", `0x${"0".repeat(63)}a`, RAIL_COIN] })!;
  const readsAgain = () => {
    const every = query().observers[0]!.options.refetchInterval;
    return Number(typeof every === "function" ? every(query()) : every) > 0;
  };
  // Delayed, then ready but still counting the 10 tokens this wallet sold.
  for (const late of [{ balance: "20", wallets: [OTHER], wallet_sync: { status: "stale" } }, { balance: "30", indexed: "10", others: [OTHER] }]) {
    world.pnl = held("2", late);
    await act(async () => { await invalidateAfter(client, { kind: "trade" }); });
    await render(0n);
    await act(async () => settleQueries(client));
    assert.ok(same(), "the other wallet still holds 20");
    assert.ok(readsAgain(), "the card is not left waiting");
  }
  // Both wallets are empty: nothing is left to wait for, even while the index syncs.
  world.pnl = held(null, { balance: "0", wallets: [], wallet_sync: { status: "syncing" } });
  await act(async () => { await invalidateAfter(client, { kind: "trade" }); });
  await render(0n);
  await waitFor(() => !container.querySelector("[data-coin-position]"), "the card goes", 5_000);
});

test("a position read that fails once after a sale is asked again while the card keeps its place", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  world.pnl = held("2", { balance: "30", indexed: "10", others: [OTHER] });
  const { client, container, render } = await mount(true, 10n, "me", { symbol: "JOEY", memeDecimals: 0 });
  await waitFor(() => /30 JOEY/.test(container.textContent ?? ""), "the card before", 5_000);
  const open = container.querySelector("[data-coin-position]");
  const first = Promise.withResolvers<unknown>();
  world.pnl = first.promise;
  await act(async () => { void invalidateAfter(client, { kind: "trade" }); });
  await render(0n);
  world.pnl = held("2", { balance: "20", wallets: [OTHER] });
  await act(async () => first.reject(new QueryTransientError("The network is down.")));
  await waitFor(() => /20 JOEY · in another wallet/.test(container.textContent ?? ""), "the second read", 5_000);
  assert.ok(open !== null && container.querySelector("[data-coin-position]") === open);
});

test("a card keeps its place while the price after the trade is on its way, and goes at once when every token is sold", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  const { client, container, render } = await mount(true, 10n, "me", { symbol: "JOEY", memeDecimals: 0 });
  await waitFor(() => /10 JOEY.*\$100/.test(container.textContent ?? ""), "the card before the trade", 5_000);
  const open = container.querySelector("[data-coin-position]");
  world.pnl = held("2", { balance: "4", basis_usd_exact: "2" });
  await act(async () => { await invalidateAfter(client, { kind: "trade" }); });
  await render(4n, WALLET, RAIL_COIN, null);
  assert.ok(open && container.querySelector("[data-coin-position]") === open, "waiting for the price");
  await render(4n);
  await waitFor(() => /4 JOEY\$4\+100%/.test(container.textContent ?? ""), "the card after the trade", 5_000);
  await act(async () => { await invalidateAfter(client, { kind: "trade" }); });
  await render(0n);
  assert.ok(!container.querySelector("[data-coin-position]"), "nothing is left to wait for");
});

test("a balance the index has not caught up with waits for its one retry before the cost is called unavailable", async (t) => {
  const before = world.pnl;
  t.after(() => { world.pnl = before; });
  world.pnl = held("2", { indexed: "5" });
  const { client, container } = await mount(true, 10n, "me", { symbol: "JOEY", memeDecimals: 0 });
  await act(async () => settleQueries(client));
  assert.equal(world.reads, 1);
  assert.ok(container.querySelector('[aria-busy="true"]'));
  assert.doesNotMatch(container.textContent ?? "", /Cost unavailable/);
  await waitFor(() => /Cost unavailable/.test(container.textContent ?? ""), "the retry answers the same", 10_000);
  assert.equal(world.reads, 2);
});
