import assert from "node:assert/strict";
import test from "node:test";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import type { PrivyRuntime } from "#web/components/auth/privy-session.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { PrivySessionContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { ActiveSessionSignerProvider } = await import("./ActiveSessionSignerProvider.tsx");
const { useLaunchpadSigners } = await import("./LaunchpadSignerProvider.tsx");

for (const matches of [true, false]) {
  test(`thesis posting creates one selected Privy wallet and requires a matching identity (${matches})`, async (t) => {
    const key = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(7));
    const address = key.toSuiAddress();
    const id = "did:privy:thesis";
    let created = 0;
    const runtime = {
      authenticated: true, user: { id, linkedAccounts: [] },
      async createWallet() {
        created++;
        return { user: { id, linkedAccounts: [{
          type: "wallet", chainType: "sui", connectorType: "embedded", walletClientType: "privy", imported: false,
          id: "embedded", recoveryMethod: "privy-v2", address, publicKey: key.getPublicKey().toBase64(),
        }] } };
      },
    } as unknown as PrivyRuntime;
    t.mock.method(globalThis, "fetch", async () => Response.json({
      address: created ? (matches ? address : `0x${"b".repeat(64)}`) : null,
      signer: "privy", fee: "sponsored", coins: null, as_of_ms: 0,
    }));
    const client = createTestQueryClient();
    const root = createRoot(dom.document.createElement("div"));
    t.after(async () => { await act(async () => root.unmount()); client.clear(); });
    let source!: ReturnType<typeof useLaunchpadSigners>;
    function Probe() { source = useLaunchpadSigners(); return null; }
    const session = privySessionValue(runtime, true, async () => runtime, () => () => undefined);
    await act(async () => root.render(withQueryClient(client,
      <SocialViewerProvider signedIn sessionIdentity={id} getAccessToken={async () => "token"}>
        <PrivySessionContext value={session}>
          <ActiveSessionSignerProvider network="mainnet" createWalletOnConnect><Probe /></ActiveSessionSignerProvider>
        </PrivySessionContext>
      </SocialViewerProvider>,
    )));
    await act(async () => settleQueries(client));
    assert.equal(created, 0);
    await assert.rejects(source.connect("wallet"), /unavailable/);
    await act(async () => {
      const connected = Promise.all([source.connect("privy"), source.connect("privy")]);
      if (matches) assert.deepEqual((await connected).map((signer) => signer.address), [address, address]);
      else await assert.rejects(connected, /could not be verified/);
    });
    assert.equal(created, 1);
  });
}
