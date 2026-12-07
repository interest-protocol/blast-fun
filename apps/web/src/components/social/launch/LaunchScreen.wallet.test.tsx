import assert from "node:assert/strict";
import test from "node:test";
import type { SocialMeAccount } from "@blast/core/web/contracts/me.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { walletIdentityQuery, walletIdentityScope } = await import("../queries.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { LaunchpadWalletSignerProvider } = await import("../../launchpad/transaction/LaunchpadWalletSignerProvider");
const { useLaunchpadSigners } = await import("../../launchpad/transaction/LaunchpadSignerProvider");
const { WalletSessionProvider } = await import("../WalletSession");
const { LaunchScreen } = await import("./LaunchScreen");
const { launchStore, launchPublishAction } = await import("./launch-store");
const { loadPublishSigner } = await import("../create/create-publish-wallet.ts");

test("Launch uses the menu session for a creator with both an embedded wallet and Slush", async (t) => {
  const embedded = `0x${"a".repeat(64)}`;
  const slush = `0x${"b".repeat(64)}`;
  const account: SocialMeAccount = {
    account_id: "creator", kind: "new", callsign: "creator", display_name: null, avatar_url: null, x_handle: null,
    verified: false, onboarding: { shown: true, completed: true }, privacy: "private", sharing_since_ms: null,
    wallets: [{ address: embedded, kind: "embedded", linked_at_ms: 1 }, { address: slush, kind: "slush", linked_at_ms: 2 }],
  };
  let walletFailure: 401 | 503 | null = null;
  const plans: { creator: string; step: string; fee: string }[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), "https://blast.test").pathname;
    if (path === "/api/social/me/wallet") {
      const oauth = new Headers(init?.headers).get("authorization") === "Bearer selected-privy";
      if (!oauth && walletFailure === 401) return new Response("Session expired", { status: 401 });
      if (!oauth && walletFailure === 503) return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
      return Response.json({ address: oauth ? embedded : slush, signer: oauth ? "privy" : "wallet", fee: "sponsored", coins: null, as_of_ms: 0 });
    }
    if (path.endsWith("/publish")) {
      plans.push(JSON.parse(String(init?.body)));
      return Response.json({ error: { code: "publish_unavailable", reasons: [] } }, { status: 409 });
    }
    if (path === "/api/social/me/launches") return Response.json({ drafts: [] });
    return new Response(null, { status: 404 });
  });
  const client = createTestQueryClient();
  const root = createRoot(dom.document.createElement("div"));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  let mounts = 0;
  let source: ReturnType<typeof useLaunchpadSigners> | undefined;
  function SignerProbe() {
    useEffect(() => { mounts++; }, []);
    source = useLaunchpadSigners();
    return null;
  }
  const context = { rules: null, publish: { available: true, reasons: [] } } as const;
  const render = async (sessionIdentity: string, token: string | null) => {
    await act(async () => root.render(withQueryClient(client,
      <SocialAccountContext value={{ status: "ready", account, refresh() {} }}>
        <SocialViewerProvider signedIn callsign="creator" sessionIdentity={sessionIdentity} getAccessToken={async () => token}>
          <WalletSessionProvider initialSelection={sessionIdentity === "wallet" ? "wallet" : "privy"}>
            <LaunchScreen context={context} />
            <LaunchpadWalletSignerProvider withSignIn privyAppId="test" nonce="test" network="mainnet">
              <SignerProbe />
            </LaunchpadWalletSignerProvider>
          </WalletSessionProvider>
        </SocialViewerProvider>
      </SocialAccountContext>,
    )));
    await act(async () => settleQueries(client));
    return launchStore.get().selfAddress;
  };
  assert.equal(await render("did:privy:creator", "selected-privy"), embedded);
  const expected = await render("wallet", null);
  assert.equal(expected, slush);
  assert.ok(source);
  assert.deepEqual(source.kinds, ["wallet"], "coin-page actions only offer the selected signer");
  const coinSigner = await source.connect("wallet");
  assert.equal(coinSigner.address, slush);
  assert.equal(typeof coinSigner.signPersonalMessage, "function");
  await assert.rejects(source.connect("privy"), /active wallet changed/);
  const locks = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: (name: string, _options: unknown, run: (lock: { name: string }) => unknown) => run({ name }) },
  });
  t.after(() => {
    if (locks) Object.defineProperty(navigator, "locks", locks);
    else Reflect.deleteProperty(navigator, "locks");
  });
  await act(async () => {
    const { draft } = launchStore.get();
    launchStore.set({ version: 1, draft: { ...draft, name: "Test launch", symbol: "FF" } });
    launchPublishAction.get()!();
  });
  await waitFor(() => launchStore.get().publishError, "the fixture refusal after the first publish request", 5_000);
  assert.deepEqual(plans.map(({ creator, step, fee }) => ({ creator, step, fee })), [{ creator: slush, step: "publish_coin", fee: "wallet" }]);
  await assert.rejects(loadPublishSigner({ getAccessToken: async () => "selected-privy" }, expected, null, "wallet"), /couldn’t be verified/);
  walletFailure = 503;
  const scope = walletIdentityScope({ sessionIdentity: "wallet", callsign: "creator" });
  await act(async () => {
    await client.invalidateQueries({ queryKey: walletIdentityQuery(scope, async () => null).queryKey, exact: true });
    await settleQueries(client);
  });
  assert.equal(launchStore.get().selfAddress, slush, "a temporary outage preserves the reviewed address");
  assert.equal(source.current()?.address, slush);
  const funding = { deposit: { address: slush, title: "Deposit 1 SUI", quoted: true }, publishStep: "publish_coin", publishError: "Insufficient gas", sheetOpen: true } as const;
  await act(async () => launchStore.set(funding));
  assert.equal(launchStore.get().deposit?.address, slush);
  walletFailure = 401;
  await act(async () => {
    await client.invalidateQueries({ queryKey: walletIdentityQuery(scope, async () => null).queryKey, exact: true });
    await settleQueries(client);
  });
  assert.equal(source.current(), null);
  assert.equal(mounts, 1, "wallet refresh failures retain the mounted thesis or migration flow");
  assert.equal(launchStore.get().selfAddress, null, "an expired Slush session cannot fall back to the linked embedded wallet");
  assert.equal(launchStore.get().deposit, null, "an expired wallet removes its deposit QR");
  assert.equal(await render("did:privy:creator", "selected-privy"), embedded, "switching back restores the embedded publishing address");
  await act(async () => launchStore.set(funding));
  assert.equal(launchStore.get().sheetOpen, false, "a late funding refusal for Slush cannot show its deposit sheet under the embedded wallet");
});
