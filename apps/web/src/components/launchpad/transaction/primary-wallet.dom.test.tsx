import assert from "node:assert/strict";
import test from "node:test";

import { Ed25519PublicKey } from "@mysten/sui/keypairs/ed25519";
import { QueryClient } from "@tanstack/react-query";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { PrivyRuntime } from "#web/components/auth/privy-session.ts";
import type { SignerBridge } from "./launchpad-signer-provider-model.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PrivySessionContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { WalletSessionProvider } = await import("#web/components/social/WalletSession.tsx");
const { CoinTradeSignerProvider, useCoinTradeWallet } = await import("../trade/CoinTradeSignerProvider.tsx");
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
      authenticated: true, user: { id, linkedAccounts }, createWallet, signRawHash, getAccessToken,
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
