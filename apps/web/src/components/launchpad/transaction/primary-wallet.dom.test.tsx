import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { Ed25519PublicKey } from "@mysten/sui/keypairs/ed25519";
import { QueryClient } from "@tanstack/react-query";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { PrivyRuntime } from "#web/components/auth/privy-session.ts";
import type { SignerBridge } from "./launchpad-signer-provider-model.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PrivySessionContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { fetchSocialAccount } = await import("#web/components/social/social-account-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { WalletSessionProvider } = await import("#web/components/social/WalletSession.tsx");
const { CoinTradeSignerProvider, useCoinTradeWallet } = await import("../trade/CoinTradeSignerProvider.tsx");
const { currentPrivySigner } = await import("./privy-signer.ts");
const { default: LaunchpadWalletBridge } = await import("./LaunchpadWalletBridge.tsx");

function account(value: number) {
  const key = new Ed25519PublicKey(new Uint8Array(32).fill(value));
  return {
    type: "wallet", id: "fixture-" + value, chainType: "sui", connectorType: "embedded",
    walletClientType: "privy", recoveryMethod: "privy-v2", imported: false,
    address: key.toSuiAddress(), publicKey: key.toBase64(),
  };
}

function TradeAddress() {
  const wallet = useCoinTradeWallet();
  return <output>{wallet?.address ?? wallet?.problem}</output>;
}

const main = account(1);
const ai = account(2);
const setup = { privyAppId: "fixture", network: "mainnet", nonce: "fixture" };

for (const [label, linkedAccounts] of [
  ["AI first", [ai, main]],
  ["main first", [main, ai]],
  ["main only", [main]],
  ["AI only", [ai]],
] as const) {
  test("Coin and Launchpad require the verified main with SDK inventory " + label, async (t) => {
    const id = "did:privy:test";
    const createWallet = t.mock.fn();
    const signRawHash = t.mock.fn();
    const getAccessToken = async () => "fixture-token";
    const runtime = {
      authenticated: true, user: { id, linkedAccounts }, createWallet, signRawHash, suiSigner: currentPrivySigner, getAccessToken,
    } as unknown as PrivyRuntime;
    const session = privySessionValue(runtime, true, async () => runtime, () => () => {});
    const client = new QueryClient();
    const view = document.createElement("div");
    const root = createRoot(view);
    t.after(async () => {
      await act(async () => root.unmount());
      client.clear();
    });

    let reads = 0;
    let address = main.address;
    t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      // The independent direct-wallet bridge requests Slush metadata on first mount.
      if (url === "https://api.slush.app/api/wallet/metadata") {
        return Response.json({ id: "fixture", walletName: "Slush", icon: "fixture", enabled: true });
      }
      assert.equal(url, "/api/social/me/wallet?identity=1");
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer fixture-token");
      reads++;
      return Response.json({ address, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 123 });
    });

    const mounted: { bridge: SignerBridge | null } = { bridge: null };
    await act(async () => root.render(
      <QueryProvider client={client}>
        <PrivySessionContext value={session}>
          <WalletSessionProvider initialSelection="privy">
            <SocialViewerProvider signedIn sessionIdentity={id} getAccessToken={getAccessToken}>
              <CoinTradeSignerProvider {...setup}><TradeAddress /></CoinTradeSignerProvider>
              <LaunchpadWalletBridge {...setup} register={(value) => { mounted.bridge = value; }} />
            </SocialViewerProvider>
          </WalletSessionProvider>
        </PrivySessionContext>
      </QueryProvider>,
    ));
    await waitFor(() => view.textContent, "verified Coin signer", 3_000);
    const bridge = mounted.bridge;
    assert.ok(bridge);
    assert.equal(bridge.current(), null);
    if (label === "AI only") {
      assert.match(view.textContent, /wallet could not load/);
      await assert.rejects(bridge.connect("privy"), /verify your main Sui wallet/);
      assert.equal(bridge.current(), null);
      assert.equal(reads, 2);
      assert.equal(signRawHash.mock.callCount(), 0);
      assert.equal(createWallet.mock.callCount(), 0);
      return;
    }
    assert.equal(view.textContent, main.address);
    const connected = await bridge.connect("privy");
    assert.equal(connected.address, main.address);
    assert.equal(bridge.current()?.address, main.address);
    assert.equal(reads, 2);

    address = account(3).address;
    await assert.rejects(bridge.connect("privy"), /verify your main Sui wallet/);
    assert.equal(bridge.current(), null);
    await assert.rejects(connected.signTransaction(new Uint8Array([1, 2, 3])), /active account changed/);
    assert.equal(signRawHash.mock.callCount(), 0);
    assert.equal(createWallet.mock.callCount(), 0);
  });
}

const newDid = "did:privy:first-login";
const profile = {
  account_id: "00000000-0000-4000-8000-000000000001", kind: "new", callsign: "pilot_one",
  display_name: "Pilot One", avatar_url: null, x_handle: null, verified: false,
  onboarding: { shown: false, completed: false }, privacy: "public", sharing_since_ms: null, wallets: [],
};
const walletUrl = "/api/social/me/wallet?identity=1";
const meUrl = "/api/social/me";
const createUrl = "/api/social/accounts";
const accountRequired = () => Response.json({ error: { code: "account_required" } }, { status: 409 });
const identity = (address: string | null) => Response.json({ address, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 123 });

async function firstLogin(t: TestContext, responses: (Response | Promise<Response>)[]) {
  const calls: string[] = [];
  const user = { id: newDid, linkedAccounts: [] as ReturnType<typeof account>[] };
  const getAccessToken = async () => "first-token";
  const createWallet = t.mock.fn(async () => {
    user.linkedAccounts.push(main);
    return { user };
  });
  const signRawHash = t.mock.fn();
  const runtime = { authenticated: true, user, getAccessToken, createWallet, signRawHash, suiSigner: currentPrivySigner } as unknown as PrivyRuntime;
  const client = new QueryClient();
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    assert.equal(signRawHash.mock.callCount(), 0);
  });
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "https://api.slush.app/api/wallet/metadata") {
      return Response.json({ id: "fixture", walletName: "Slush", icon: "fixture", enabled: true });
    }
    calls.push(url);
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer first-token");
    assert.equal(init.method ?? "GET", url === createUrl ? "POST" : "GET");
    const response = responses.shift();
    assert.ok(response, "unexpected request " + url);
    return response;
  });

  const mounted: { bridge: SignerBridge | null } = { bridge: null };
  const register = (bridge: SignerBridge | null) => { mounted.bridge = bridge; };
  const load = async () => runtime;
  async function render(current: PrivyRuntime) {
    const session = privySessionValue(current, true, load, () => () => {});
    await act(async () => root.render(
      <QueryProvider client={client}>
        <PrivySessionContext value={session}>
          <LaunchpadWalletBridge {...setup} register={register} />
        </PrivySessionContext>
      </QueryProvider>,
    ));
  }
  await render(runtime);
  const bridge = mounted.bridge;
  assert.ok(bridge);
  const switchUser = () => render({ ...runtime, user: { ...runtime.user!, id: "did:privy:another" } });
  return { bridge, calls, client, createWallet, getAccessToken, switchUser };
}

test("first Launchpad login provisions a missing Blast account, then checks the primary before and after wallet creation", async (t) => {
  const { bridge, calls, createWallet } = await firstLogin(t, [
    accountRequired(), Response.json({ account: null }), Response.json({ account: profile }, { status: 201 }),
    identity(null), identity(main.address),
  ]);
  assert.equal((await bridge.connect("privy")).address, main.address);
  assert.equal(bridge.current()?.address, main.address);
  assert.deepEqual(calls, [walletUrl, meUrl, createUrl, walletUrl, walletUrl]);
  assert.equal(createWallet.mock.callCount(), 1);
});

test("Launchpad joins SocialSession's in-flight account creation instead of posting twice", async (t) => {
  const created = Promise.withResolvers<Response>();
  const { bridge, client, calls, createWallet, getAccessToken } = await firstLogin(t, [
    Response.json({ account: null }), created.promise, accountRequired(), identity(null), identity(main.address),
  ]);
  const onboarding = client.fetchQuery({
    queryKey: queryKeys.me.account(newDid),
    queryFn: ({ signal }) => fetchSocialAccount({ getAccessToken, signal }),
  });
  await waitFor(() => calls.includes(createUrl), "SocialSession creating account", 3_000);
  const connecting = bridge.connect("privy");
  await waitFor(() => calls.includes(walletUrl), "first wallet read", 3_000);
  assert.equal(createWallet.mock.callCount(), 0);
  created.resolve(Response.json({ account: profile }, { status: 201 }));
  await onboarding;
  assert.equal((await connecting).address, main.address);
  assert.deepEqual(calls, [meUrl, createUrl, walletUrl, walletUrl, walletUrl]);
  assert.equal(createWallet.mock.callCount(), 1);
});

test("a DID switch while reading the profile cannot provision the new user's account or wallet", async (t) => {
  const pending = Promise.withResolvers<Response>();
  const { bridge, calls, createWallet, switchUser } = await firstLogin(t, [accountRequired(), pending.promise]);
  const connecting = bridge.connect("privy");
  await waitFor(() => calls.includes(meUrl), "first profile read", 3_000);
  await switchUser();
  pending.resolve(Response.json({ account: null }));
  await assert.rejects(connecting);
  assert.deepEqual(calls, [walletUrl, meUrl]);
  assert.equal(createWallet.mock.callCount(), 0);
  assert.equal(bridge.current(), null);
});

for (const stage of ["identity", "profile"] as const) {
  test("a refused Privy token at " + stage + " never provisions an account or wallet", async (t) => {
    const denied = Response.json({ error: { code: "unauthorized" } }, { status: 401 });
    const { bridge, calls, createWallet } = await firstLogin(t, stage === "identity" ? [denied] : [accountRequired(), denied]);
    await assert.rejects(bridge.connect("privy"));
    assert.deepEqual(calls, stage === "identity" ? [walletUrl] : [walletUrl, meUrl]);
    assert.equal(createWallet.mock.callCount(), 0);
    assert.equal(bridge.current(), null);
  });
}
