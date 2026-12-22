import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

/** Quick Buy waits on a restoring session only once the page is live; the server paint stays a guest's. */

installTestDom();

const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { homeWalletReadiness, useHomeWalletIdentity } = await import("./use-trading-portfolio");

function Pending() {
  return <i>{String(useHomeWalletIdentity().walletPending)}</i>;
}

function viewer(status: "loading" | "signed_out") {
  return <SocialViewerProvider sessionPending={status === "loading"} signedIn={false}>
    <SocialAccountContext value={{ status, account: null, refresh() {} }}>
      <Pending />
    </SocialAccountContext>
  </SocialViewerProvider>;
}

async function hydrated(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(withQueryClient(createTestQueryClient(), node)));
  const text = container.textContent;
  await act(async () => root.unmount());
  container.remove();
  return text;
}

test("a restoring session greys Quick Buy only after hydration, never on the server paint", async () => {
  assert.equal(renderToString(withQueryClient(createTestQueryClient(), viewer("loading"))), "<i>false</i>");
  assert.equal(await hydrated(viewer("loading")), "true");
  assert.equal(await hydrated(viewer("signed_out")), "false");
});

test("a signer the account does not list: background rechecks keep it steady; the trader's reconnect waits, then buys or asks to sign in again", async (t) => {
  const { fixtureWallet } = await import("../../../../test/fixtures/social/trade/trade-fixtures.ts");
  const listed = `0x${"ca1".padEnd(64, "0")}`;
  const other = `0x${"b0b".padEnd(64, "0")}`;
  let signer = other;
  let down = false;
  let refusal = 0;
  let gate: PromiseWithResolvers<void> | null = null;
  let accountRefreshes = 0;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    if (String(url) !== "/api/social/me/wallet?identity=1") return Response.json({});
    await gate?.promise;
    if (down) throw new TypeError("Failed to fetch");
    if (refusal) return Response.json({ error: { code: "refused", message: "No." } }, { status: refusal });
    return Response.json({ ...fixtureWallet("sponsored"), address: signer, coins: null });
  });
  const account = { account_id: "acct", wallets: [{ kind: "embedded", address: listed }, { kind: "external", address: `0x${"e".repeat(64)}` }] };
  const latest: { seen?: ReturnType<typeof useHomeWalletIdentity> } = {};
  function Probe() {
    const identity = useHomeWalletIdentity();
    useEffect(() => { latest.seen = identity; });
    return null;
  }
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => { gate?.resolve(); await act(async () => root.unmount()); container.remove(); client.clear(); });
  const tree = withQueryClient(client, <SocialViewerProvider callsign="kai" signedIn>
    <SocialAccountContext value={{ status: "ready", account: account as never, refresh() { accountRefreshes += 1; } }}>
      <Probe />
    </SocialAccountContext>
  </SocialViewerProvider>);
  // Wait for the reads in flight, without starting any (only the hook may ask again), then let the
  // screen hear it: TanStack tells observers on a later timer, which `act` alone can beat, and the
  // "nothing changed" checks after a settle would otherwise pass on the previous render.
  const settle = async () => {
    await waitFor(() => client.isFetching() === 0 && client.isMutating() === 0, "the account and signer reads settle");
    await act(async () => settleQueries(client));
  };
  const settled = (screen: () => boolean, description: string) =>
    waitFor(() => client.isFetching() === 0 && client.isMutating() === 0 && screen(), description);
  const held = async (start: () => unknown) => {
    gate = Promise.withResolvers<void>();
    await act(async () => { void start(); });
    await waitFor(() => client.isFetching() > 0, "a signer read is in flight");
    // Let the screen hear of the read in flight before the caller checks what it shows. Nothing on
    // screen may change (that is what the caller asserts), so there is no condition to wait for:
    // pass TanStack's own setTimeout(0) observer notice, which a busy host cannot reorder.
    // eslint-disable-next-line no-restricted-syntax -- passes TanStack's real observer timer; no screen condition exists
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    return gate;
  };
  await act(async () => root.render(tree));
  // `settle` alone can pass before the first signer read starts; wait for that read to have answered.
  await waitFor(() => client.isFetching() === 0 && latest.seen?.walletPending === false, "the first signer read answers");
  assert.equal(latest.seen?.address, undefined, "an unlisted signer never buys");
  assert.equal(latest.seen?.unavailable, true);
  assert.equal(latest.seen?.walletPending, false);

  // The read's own recheck (an outage recheck, a new observer) changes nothing on screen.
  let release = await held(() => client.refetchQueries());
  assert.equal(latest.seen?.walletPending, false, "a background recheck never greys the ⚡");
  assert.equal(latest.seen?.unavailable, true, "nor flips the portfolio to loading");
  release.resolve();
  await settle();

  // A reconnect whose read fails proves nothing about the account: the next tap reads again rather
  // than telling the trader the wallet is not theirs.
  down = true;
  await act(async () => latest.seen?.reconnect());
  await settle();
  assert.equal(latest.seen?.address, undefined);
  assert.equal(latest.seen?.reconnected, false, "a failed read never asks to sign in again");
  down = false;

  // The trader's tap reconnects and still finds the unlisted signer: reading again will not fix it.
  release = await held(() => latest.seen?.reconnect());
  // `held` returns once the read is in flight; the render that greys the ⚡ may land a tick later.
  await waitFor(() => latest.seen?.walletPending === true, "the ⚡ waits while the tap's reconnect reads");
  assert.equal(latest.seen?.unavailable, true);
  release.resolve();
  // `settle` passes once the cache is idle, which can be before React commits the reconnect's
  // result; wait for the screen itself.
  await settled(() => latest.seen?.reconnected === true && latest.seen.walletPending === false, "the reconnect lands: the next tap asks to sign in again");
  assert.equal(accountRefreshes, 2, "each reconnect reads the account again");

  // A wallet linked since: the next reconnect finds it and the episode ends.
  signer = listed;
  await act(async () => latest.seen?.reconnect());
  await settled(() => latest.seen?.address === listed, "the next tap buys with the listed signer");
  assert.equal(latest.seen?.unavailable, false);
  assert.equal(latest.seen?.reconnected, false);

  // A recheck that cannot be answered keeps the wallet; one the server refuses clears it for good.
  const recheck = async () => {
    await act(async () => client.refetchQueries());
    await settle();
    return latest.seen?.address;
  };
  refusal = 429;
  assert.equal(await recheck(), listed, "a busy server never empties the header");
  down = true;
  assert.equal(await recheck(), listed, "nor does a dropped connection");
  down = false;
  refusal = 403;
  assert.equal(await recheck(), undefined, "a refused signer clears");
  down = true;
  assert.equal(await recheck(), undefined, "and a later drop does not bring it back");
});

for (const [name, wallets, identity] of [
  ["a ready account with no wallets", [], null],
  ["a signer read that names no signer", [{ kind: "external", address: `0x${"e".repeat(64)}` }], { address: null }],
] as const) test(`${name}: the reconnect reads again, then asks to sign in again`, async (t) => {
  const { fixtureWallet } = await import("../../../../test/fixtures/social/trade/trade-fixtures.ts");
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) =>
    Response.json(identity && String(url) === "/api/social/me/wallet?identity=1" ? { ...fixtureWallet("sponsored"), ...identity, coins: null } : {}));
  const latest: { seen?: ReturnType<typeof useHomeWalletIdentity> } = {};
  function Probe() {
    const identity = useHomeWalletIdentity();
    useEffect(() => { latest.seen = identity; });
    return null;
  }
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider callsign="kai" signedIn>
    <SocialAccountContext value={{ status: "ready", account: { account_id: "acct", wallets } as never, refresh() {} }}>
      <Probe />
    </SocialAccountContext>
  </SocialViewerProvider>)));
  await waitFor(() => client.isFetching() === 0 && latest.seen?.walletPending === false && latest.seen?.unavailable === true, "the signer read answers: no wallet signs here");
  assert.equal(latest.seen?.reconnected, false, "the first tap reconnects");
  await act(async () => latest.seen?.reconnect());
  await waitFor(() => client.isMutating() === 0 && latest.seen?.reconnected === true, "the reconnect settles");
  assert.equal(latest.seen?.address, undefined);
});

test("wallet readiness: what waits and what cannot trade", () => {
  const base = { active: true, address: undefined, sessionPending: false, status: "ready", walletCount: 2, signerPending: false, reconnecting: false } as const;
  const cases = [
    ["a verified wallet trades", { address: "0x1" }, { unavailable: false, walletPending: false }],
    ["a restoring session waits", { active: false, sessionPending: true }, { unavailable: false, walletPending: true }],
    ["the account still loading waits", { status: "loading" }, { unavailable: false, walletPending: true }],
    ["the signer read pending waits", { signerPending: true }, { unavailable: false, walletPending: true }],
    ["a signer the account does not list cannot trade", {}, { unavailable: true, walletPending: false }],
    ["an account with no wallets cannot trade", { walletCount: 0 }, { unavailable: true, walletPending: false }],
    ["an account error cannot trade", { status: "error" }, { unavailable: true, walletPending: false }],
    ["a reconnect waits even when unavailable", { reconnecting: true }, { unavailable: true, walletPending: true }],
  ] as const;
  for (const [name, input, expected] of cases) {
    assert.deepEqual(homeWalletReadiness({ ...base, ...input }), expected, name);
  }
});

const embedded = `0x${"a".repeat(64)}`;
const external = `0x${"b".repeat(64)}`;
const second = `0x${"c".repeat(64)}`;

for (const [scenario, session, candidate, signer, switching = false] of [
  ["Privy with a linked wallet", "did:privy:test", embedded, embedded],
  ["direct wallet", "wallet", external, external],
  ["trading rows", "wallet", external, external],
  ["switch to Privy", "did:privy:test", embedded, embedded, true],
  ["switch to direct wallet", "wallet", external, external, true],
  ["expired summary", "wallet", external, external],
  ["a different listed signer", "wallet", external, embedded, true],
  ["an unlisted signer", "wallet", external, second, true],
  ["switch with two external wallets", "wallet", external, external, true],
  ["two external wallets", "wallet", undefined, second],
] as const) {
  test(`summary during signer verification: ${scenario}`, async (t) => {
    const { fixtureWallet } = await import("../../../../test/fixtures/social/trade/trade-fixtures.ts");
    const { useHomeWalletPortfolio } = await import("./use-trading-portfolio");
    const { portfolioQuery, PORTFOLIO_STALE_MS } = await import("../queries");
    const { GC_MS } = await import("#web/lib/query/client.ts");
    // Match the real client while an early prefetch has no active observers.
    const client = createTestQueryClient({ queries: { gcTime: GC_MS } });
    const slowSummary = scenario === "switch with two external wallets";
    const summary = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const reads: (string | null)[] = [];
    let aborts = 0;
    let verifying = false;
    const wallets = [
      { kind: "embedded", address: embedded }, { kind: "external", address: external },
      ...(candidate && !slowSummary ? [] : [{ kind: "slush", address: second }]),
    ];
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://blast.test");
      if (url.pathname === "/api/social/me/wallet") {
        verifying = true;
        await gate.promise;
        return Response.json({ ...fixtureWallet("sponsored"), address: signer, coins: null });
      }
      if (url.pathname !== "/api/social/me/portfolio") return Response.json({});
      const wallet = url.searchParams.get("wallet");
      reads.push(wallet);
      if (slowSummary) {
        init?.signal?.addEventListener("abort", () => { aborts++; });
        await summary.promise;
      }
      return Response.json({
        balances: { sui: { atoms: wallet === external ? "1" : "2", usd: null }, usdc: { atoms: "0", usd: null } },
        positions: [], commitments: null, coins: [], vesting: null, totals: null, trend: null, prices_as_of_ms: null,
        unavailable: [], wallet_sync: { checkpoint: "10", as_of_ms: 100, status: "ready" },
      });
    });
    const output = new Set<string>();
    function Probe() {
      const { address, portfolio, summaryUpdatedAt } = useHomeWalletPortfolio(true, scenario === "trading rows");
      const value = JSON.stringify([address, portfolio?.balances?.sui.atoms, summaryUpdatedAt > 0]);
      useEffect(() => { output.add(value); }, [value]);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    t.after(async () => { gate.resolve(); summary.resolve(); await act(async () => root.unmount()); client.clear(); });
    const token = async () => session === "wallet" ? null : "token";
    const account = { account_id: "acct", wallets };
    const render = (loading: boolean) => act(async () => root.render(withQueryClient(client,
      <SocialViewerProvider signedIn sessionPending={loading} sessionIdentity={session} callsign={loading ? null : "kai"} getAccessToken={token}>
        <SocialAccountContext value={loading
          ? { status: "loading", account: null, pendingPortfolioWallet: candidate, refresh() {} }
          : { status: "ready", account: account as never, refresh() {} }}>
          <Probe /><Probe />
        </SocialAccountContext>
      </SocialViewerProvider>)));
    const key = portfolioQuery(token, undefined, true, candidate).queryKey;
    if (switching) {
      await render(true);
      await waitFor(() => slowSummary ? reads.length : client.getQueryState(key)?.status === "success", "summary while account is pending", 3000);
      assert.deepEqual(reads, [candidate]);
      assert.equal(verifying, false, "signer validation still needs the account");
      assert.deepEqual([...output], [JSON.stringify([null, null, false])]);
    }
    await render(false);
    await waitFor(() => verifying && (slowSummary || !candidate || client.getQueryState(key)?.status === "success"), "overlapping reads", 5000);
    const expected = candidate ? [candidate] : [];
    if (scenario === "trading rows") {
      expected.push(external);
      assert.ok(client.getQueryData(portfolioQuery(token, undefined, false, external).queryKey));
    }
    assert.deepEqual(reads, expected);
    const hidden = JSON.stringify([null, null, false]);
    assert.deepEqual([...output], [hidden]);
    if (scenario === "expired summary") {
      client.setQueryData(key, (data) => data, { updatedAt: Date.now() - PORTFOLIO_STALE_MS - 1 });
      expected.push(signer);
    }
    gate.resolve();
    if (slowSummary) {
      await waitFor(() => output.has(JSON.stringify([signer, null, false])), "signer while portfolio is pending", 3000);
      assert.equal(aborts, 0, "the account response must not cancel the verified wallet read");
      summary.resolve();
    }
    await act(async () => settleQueries(client));
    const listed = wallets.some(({ address }) => address === signer);
    if (listed && signer !== candidate) expected.push(signer);
    assert.deepEqual(reads, expected);
    const ready = JSON.stringify([signer, signer === external ? "1" : "2", true]);
    // When the verified signer differs, its own summary may still be loading.
    if (listed && (slowSummary || signer !== candidate)) output.delete(JSON.stringify([signer, null, false]));
    assert.deepEqual([...output], listed ? [hidden, ready] : [hidden]);
  });
}
