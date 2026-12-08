import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

/** Quick Buy waits on a restoring session only once the page is live; the server paint stays a guest's. */

installTestDom();

const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { useHomeWalletIdentity } = await import("./use-trading-portfolio");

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
  let gate: PromiseWithResolvers<void> | null = null;
  let accountRefreshes = 0;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    if (String(url) !== "/api/social/me/wallet?identity=1") return Response.json({});
    await gate?.promise;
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
  // Wait for the reads in flight, without starting any: only the hook may ask again.
  const settle = () => waitFor(() => client.isFetching() === 0 && client.isMutating() === 0, "the account and signer reads settle");
  const held = async (start: () => unknown) => {
    gate = Promise.withResolvers<void>();
    await act(async () => { void start(); });
    await waitFor(() => client.isFetching() > 0, "a signer read is in flight");
    return gate;
  };
  await act(async () => root.render(tree));
  await settle();
  assert.equal(latest.seen?.address, undefined, "an unlisted signer never buys");
  assert.equal(latest.seen?.unavailable, true);
  assert.equal(latest.seen?.walletPending, false);

  // The read's own recheck (an outage recheck, a new observer) changes nothing on screen.
  let release = await held(() => client.refetchQueries());
  assert.equal(latest.seen?.walletPending, false, "a background recheck never greys the ⚡");
  assert.equal(latest.seen?.unavailable, true, "nor flips the portfolio to loading");
  release.resolve();
  await settle();

  // The trader's tap reconnects and still finds the unlisted signer: reading again will not fix it.
  release = await held(() => latest.seen?.reconnect());
  assert.equal(latest.seen?.walletPending, true, "the ⚡ waits while the tap's reconnect reads");
  assert.equal(latest.seen?.unavailable, true);
  release.resolve();
  await settle();
  assert.equal(accountRefreshes, 1, "the account is read again");
  assert.equal(latest.seen?.walletPending, false);
  assert.equal(latest.seen?.reconnected, true, "the next tap asks to sign in again");

  // A wallet linked since: the next reconnect finds it and the episode ends.
  signer = listed;
  await act(async () => latest.seen?.reconnect());
  await settle();
  assert.equal(latest.seen?.address, listed, "the next tap buys with the listed signer");
  assert.equal(latest.seen?.unavailable, false);
  assert.equal(latest.seen?.reconnected, false);
});
