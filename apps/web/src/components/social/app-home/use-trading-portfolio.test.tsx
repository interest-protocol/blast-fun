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

test("a signer the account does not list: the ⚡ is unavailable until a reconnect reads the account and signer again", async (t) => {
  const { fixtureWallet } = await import("../../../../test/fixtures/social/trade/trade-fixtures.ts");
  const listed = `0x${"ca1".padEnd(64, "0")}`;
  const other = `0x${"b0b".padEnd(64, "0")}`;
  let signer = other;
  let identityReads = 0;
  let accountRefreshes = 0;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    if (String(url) !== "/api/social/me/wallet?identity=1") return Response.json({});
    identityReads += 1;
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
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const tree = withQueryClient(client, <SocialViewerProvider callsign="kai" signedIn>
    <SocialAccountContext value={{ status: "ready", account: account as never, refresh() { accountRefreshes += 1; } }}>
      <Probe />
    </SocialAccountContext>
  </SocialViewerProvider>);
  // Wait for the reads in flight, without starting any: only the hook may ask again.
  const settle = () => waitFor(() => client.isFetching() === 0, "the account and signer reads settle");
  await act(async () => root.render(tree));
  await settle();
  assert.equal(latest.seen?.address, undefined, "an unlisted signer never buys");
  assert.equal(latest.seen?.unavailable, true);
  assert.equal(latest.seen?.walletPending, false);

  signer = listed;
  const before = identityReads;
  await act(async () => latest.seen?.reconnect());
  await settle();
  assert.equal(accountRefreshes, 1, "the account is read again");
  assert.ok(identityReads > before, "the signer is read again");
  assert.equal(latest.seen?.address, listed, "the next tap buys with the listed signer");
  assert.equal(latest.seen?.unavailable, false);
});
