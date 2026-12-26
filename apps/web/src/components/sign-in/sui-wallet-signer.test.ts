import assert from "node:assert/strict";
import test from "node:test";

import { getWalletUniqueIdentifier, type UiWallet } from "@mysten/dapp-kit-react";
import { SLUSH_WALLET_NAME } from "@mysten/slush-wallet";
import {
  getWallets,
  ReadonlyWalletAccount,
  type StandardConnectFeature,
  type StandardDisconnectFeature,
  type StandardEventsFeature,
  type SuiSignTransactionFeature,
  type SuiSignPersonalMessageFeature,
  type WalletWithFeatures,
} from "@mysten/wallet-standard";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import { connectLinkedWallet } from "../social/wallet-switch-recovery.ts";
import { walletSessionSigner } from "../social/coins/signers-model.ts";
import { walletCommitSigner } from "../social/commit/commit-signers.ts";
import type { LinkWalletChoice } from "../social/settings/link-wallet-flow.ts";
import { externalWalletApp, forgetWalletConnection, rememberWallet, socialDAppKit, subscribeExternalWalletApps, subscribeSuiSignInWallets, subscribeWalletChoices, suiSigningAccount, suiWalletSigner, WALLET_SETTLE_CAP_MS, WALLET_SETTLE_MS } from "./sui-wallet-signer.ts";
import { SLUSH_WEB_WALLET_ID } from "./wallet-sign-in-client.ts";

const ADDRESS = normalizeSuiAddress("0xa");
const OTHER = normalizeSuiAddress("0xb");
const onlyAddress = async () => assert.fail("one shared address is no choice");

/** A finished sign-in: the wallet connected and its proof was accepted. */
async function signedInWith(wallet: UiWallet, choose: () => Promise<string | null> = onlyAddress): Promise<string> {
  const signer = suiWalletSigner(wallet, choose);
  const address = await signer.connect();
  signer.remember?.();
  return address;
}
const bytes = new Uint8Array([1, 2, 3]);

function walletFixture(
  name: string = SLUSH_WALLET_NAME,
  personalSigning = true,
  id = name === SLUSH_WALLET_NAME ? "com.mystenlabs.suiwallet" : `test:${name}`,
) {
  const account = (address: string) => new ReadonlyWalletAccount({
    address,
    publicKey: new Uint8Array(32),
    chains: ["sui:mainnet"],
    features: ["sui:signTransaction", "sui:signAndExecuteTransaction", "sui:signPersonalMessage"],
  });
  const primary = account(ADDRESS);
  const other = account(OTHER);
  let accounts = [primary, other];
  let connected = [primary];
  const listeners = new Set<() => void>();
  const signed: string[] = [];
  /** Runs while the wallet approves a message, before its signature comes back. */
  let whileApproving: (() => void) | undefined;
  let connects = 0;
  let silentConnects = 0;
  /** What a silent connect answers: the accounts this wallet already authorized (none by default). */
  let remembered: typeof accounts = [];
  let silentRefusal: Error | null = null;
  let disconnects = 0;
  const wallet = {
    id,
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,PHN2Zy8+",
    chains: ["sui:mainnet"],
    get accounts() { return accounts; },
    features: {
      "standard:connect": {
        version: "1.0.0",
        async connect(input?: { silent?: boolean }) {
          if (input?.silent) {
            silentConnects++;
            if (silentRefusal) throw silentRefusal;
            return { accounts: remembered };
          }
          connects++;
          return { accounts: connected };
        },
      },
      "standard:disconnect": { version: "1.0.0", async disconnect() { disconnects++; remembered = []; } },
      "standard:events": {
        version: "1.0.0",
        on(_event, listener) {
          const notify = () => listener({ accounts });
          listeners.add(notify);
          return () => { listeners.delete(notify); };
        },
      },
      ...(personalSigning ? {
        "sui:signPersonalMessage": {
          version: "1.1.0" as const,
          async signPersonalMessage({ account, message }: Parameters<SuiSignPersonalMessageFeature["sui:signPersonalMessage"]["signPersonalMessage"]>[0]) {
            signed.push(account.address);
            whileApproving?.();
            return { bytes: toBase64(message), signature: "personal-signature" };
          },
        },
      } : {}),
      "sui:signTransaction": {
        version: "2.0.0",
        async signTransaction({ account, transaction }) {
          signed.push(account.address);
          return { bytes: await transaction.toJSON(), signature: "signature" };
        },
      },
    },
  } satisfies WalletWithFeatures<StandardConnectFeature & StandardDisconnectFeature & StandardEventsFeature & SuiSignTransactionFeature & Partial<SuiSignPersonalMessageFeature>>;
  const unregister = getWallets().register(wallet);
  const kit = socialDAppKit();
  const unsubscribe = kit.stores.$connection.subscribe(() => {});
  const uiWallet = kit.stores.$wallets.get().find((candidate) => getWalletUniqueIdentifier(candidate) === id);
  assert.ok(uiWallet);
  return {
    kit, uiWallet, primary, other, signed, wallet,
    connects: () => connects,
    silentConnects: () => silentConnects,
    disconnects: () => disconnects,
    remember(next: typeof accounts) { remembered = next; },
    whileApproving(callback: () => void) { whileApproving = callback; },
    refuseSilently(error: Error | null) { silentRefusal = error; },
    change(next: typeof accounts, returned = next) {
      accounts = next;
      connected = returned;
      for (const listener of listeners) listener();
    },
    cleanup() { unregister(); unsubscribe(); },
  };
}

test("Slush A → B → A signs with A even while dApp Kit still selects B", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  await f.kit.connectWallet({ wallet: f.uiWallet });
  f.change([f.other]);
  f.change([f.other, f.primary], [f.other]);
  assert.equal(f.kit.stores.$connection.get().account?.address, OTHER);
  assert.deepEqual(await walletCommitSigner(ADDRESS).signTransaction(bytes), {
    bytes: toBase64(bytes), signature: "signature",
  });
  assert.deepEqual(f.signed, [ADDRESS]);
  assert.equal(f.connects(), 1, "an authorized account needs no reconnection");
});

test("withdrawals also use the authorized account when another account is selected", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  f.change([f.other, f.primary], [f.other]);
  await f.kit.connectWallet({ wallet: f.uiWallet });
  const sign = t.mock.method(f.kit, "signTransaction", async (input: Parameters<typeof f.kit.signTransaction>[0]) => {
    assert.equal(input.account?.address, ADDRESS);
    assert.equal(input.transaction, toBase64(bytes));
    return { bytes: toBase64(bytes), signature: "withdraw-signature" };
  });
  const signer = walletSessionSigner(ADDRESS);
  assert.equal(signer.fee, "wallet");
  if (signer.fee === "wallet") assert.deepEqual(await signer.signTransaction(bytes), { bytes: toBase64(bytes), signature: "withdraw-signature" });
  assert.equal(sign.mock.callCount(), 1);
  assert.equal(f.connects(), 1);
});

test("signing reconnects on demand without a Blast login or a prior wallet connection", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  f.change([f.other, f.primary]);
  assert.equal(f.kit.stores.$connection.get().account, null);
  await walletCommitSigner(ADDRESS).signTransaction(bytes);
  assert.deepEqual(f.signed, [ADDRESS]);
  assert.equal(f.kit.stores.$connection.get().account?.address, OTHER);
  assert.equal(f.connects(), 1);
});

test("Slush 2026-11-21: after a reload, an address the wallet already authorized signs with no connect popup", async (t) => {
  const f = walletFixture();
  t.after(async () => { await f.kit.disconnectWallet(); f.cleanup(); });
  f.change([f.other, f.primary]);
  f.remember([f.other, f.primary]);
  assert.equal(f.kit.stores.$connection.get().isConnected, false, "a reload leaves nothing connected");
  await walletCommitSigner(ADDRESS).signTransaction(bytes);
  assert.deepEqual(f.signed, [ADDRESS]);
  assert.equal(f.connects(), 0, "one popup (sign), not two (connect, then sign)");
  f.remember([f.other]);
  await f.kit.disconnectWallet();
  await walletCommitSigner(ADDRESS).signTransaction(bytes);
  assert.equal(f.connects(), 1, "an address the wallet does not remember still asks to connect");
});

for (const [flow, signerOf] of [["a trade", walletCommitSigner], ["a withdrawal", walletSessionSigner]] as const) {
  for (const authorized of [true, false]) {
    test(`${flow} whose press ends while the wallet reconnects ${authorized ? "is never signed" : "opens no connection"}`, async (t) => {
      const f = walletFixture();
      t.after(async () => { if (authorized) await f.kit.disconnectWallet(); f.cleanup(); });
      const press = new AbortController();
      f.remember(authorized ? [f.primary] : []);
      const connect = f.wallet.features["standard:connect"].connect;
      t.mock.method(f.wallet.features["standard:connect"], "connect", (input?: { silent?: boolean }) => {
        press.abort();
        return connect(input);
      });
      await assert.rejects(async () => signerOf(ADDRESS).signTransaction(bytes, press.signal), { name: "AbortError" });
      assert.deepEqual(f.signed, []);
      assert.equal(f.connects(), 0);
    });
  }
}

test("a press that ended before the wallet reconnects asks that wallet nothing", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  for (const signerOf of [walletCommitSigner, walletSessionSigner]) {
    const press = new AbortController();
    const signing = Promise.resolve(signerOf(ADDRESS).signTransaction(bytes, press.signal));
    press.abort();
    await assert.rejects(signing, { name: "AbortError" });
  }
  assert.equal(f.silentConnects() + f.connects(), 0, "some wallets prompt on a silent connect too");
});

test("a wallet that prompts on a silent connect and is refused is not asked again", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  f.refuseSilently(new Error("User rejected the request"));
  await assert.rejects(walletCommitSigner(ADDRESS).signTransaction(bytes), /rejected/);
  assert.equal(f.connects(), 0);
  assert.deepEqual(f.signed, []);
});

test("a silent connect that ends in any closed wording is not followed by a second prompt", async () => {
  for (const error of [Object.assign(new Error("x"), { name: "PromptClosedError" }), "Prompt closed", { name: "Error", message: "Session closed" }] as unknown[]) {
    // Each wallet is unregistered before the next, so the signer can only reach this iteration's wallet.
    const f = walletFixture();
    try {
      f.refuseSilently(error as Error); // a wallet may throw a string or a plain object too
      await assert.rejects(walletCommitSigner(ADDRESS).signTransaction(bytes));
      assert.equal(f.connects(), 0, String((error as { message?: string }).message ?? error));
      assert.equal(f.silentConnects(), 1, "this iteration's own wallet was the one asked");
      assert.deepEqual(f.signed, []);
    } finally {
      f.cleanup();
    }
  }
});

test("sign-out drops the connection sign-in kept, also after a reload", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  await forgetWalletConnection();
  assert.equal(f.disconnects(), 0, "nothing saved, nothing to drop");
  await f.kit.connectWallet({ wallet: f.uiWallet });
  await forgetWalletConnection();
  assert.equal(f.kit.stores.$connection.get().isConnected, false);
  assert.equal(f.disconnects(), 1);
  f.remember([f.primary]);
  await forgetWalletConnection();
  assert.equal(f.disconnects(), 2, "the session Slush saved before the reload is removed too");
  assert.equal(f.kit.stores.$connection.get().isConnected, false);
  assert.equal(f.connects(), 1, "with no popup");
});

test("equivalent address formats do not cause a mismatch", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  await f.kit.connectWallet({ wallet: f.uiWallet });
  const signer = walletCommitSigner("0xA");
  assert.equal(signer.address, ADDRESS);
  assert.equal(walletSessionSigner("0xA").address, ADDRESS);
  await signer.signTransaction(bytes);
  assert.deepEqual(f.signed, [ADDRESS]);
  assert.equal(f.connects(), 1);
});

test("switching offers unlink for the wrong address, never for a cancellation or temporary failure", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  f.change([f.other]);
  await f.kit.connectWallet({ wallet: f.uiWallet });
  assert.equal(await connectLinkedWallet(ADDRESS, "slush"), "unavailable");
  const connect = t.mock.method(f.kit, "connectWallet", async () => { throw new Error("User rejected the request"); });
  assert.equal(await connectLinkedWallet(ADDRESS, "slush"), "rejected");
  connect.mock.mockImplementation(async () => { throw new Error("Network timeout"); });
  assert.equal(await connectLinkedWallet(ADDRESS, "slush"), "failed");
  assert.deepEqual(f.signed, []);
});

test("an account not authorized by Slush is refused before signing", async (t) => {
  const f = walletFixture();
  t.after(f.cleanup);
  f.change([f.other]);
  await f.kit.connectWallet({ wallet: f.uiWallet });
  await assert.rejects(walletCommitSigner(ADDRESS).signTransaction(bytes), /Slush has not authorized/);
  const signer = walletSessionSigner(ADDRESS);
  if (signer.fee === "wallet") await assert.rejects(signer.signTransaction(bytes), /Slush has not authorized/);
  assert.deepEqual(f.signed, []);
});

for (const name of ["Nightly", "Scallop Wallet", "Mahalo", "OKX Wallet"]) {
  test(`${name} signs in and reconnects for commits and withdrawals using its authorized account`, async (t) => {
    const stored = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => { stored.set(key, value); },
      removeItem: (key: string) => { stored.delete(key); },
    } });
    t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
    const f = walletFixture(name);
    t.after(async () => { await f.kit.disconnectWallet(); f.cleanup(); });
    const signer = suiWalletSigner(f.uiWallet, onlyAddress);
    assert.equal(await signer.connect(), ADDRESS);
    assert.equal(await signer.signPersonalMessage("challenge"), "personal-signature");
    signer.remember?.();
    await signer.disconnect();
    assert.equal(f.kit.stores.$connection.get().isConnected, false);
    assert.equal(stored.get(`blast:social:sign-in:v1:wallet-id:${ADDRESS}`), getWalletUniqueIdentifier(f.uiWallet));
    f.change([f.other, f.primary], [f.other, f.primary]);
    await walletCommitSigner(ADDRESS).signTransaction(bytes);
    assert.equal(f.kit.stores.$connection.get().wallet?.name, name);
    const withdrawal = walletSessionSigner(ADDRESS);
    if (withdrawal.fee === "wallet") await withdrawal.signTransaction(bytes);
    assert.deepEqual(f.signed, [ADDRESS, ADDRESS, ADDRESS]);
    await f.kit.disconnectWallet();
    stored.set(`blast:social:sign-in:v1:wallet:${OTHER}`, name);
    await walletCommitSigner(OTHER).signTransaction(bytes);
    assert.equal(f.kit.stores.$connection.get().wallet?.name, name, "an existing name-only choice still works");
    f.change([f.other]);
    await assert.rejects(walletCommitSigner(ADDRESS).signTransaction(bytes), /has not authorized/);
    assert.deepEqual(f.signed, [ADDRESS, ADDRESS, ADDRESS, OTHER]);
  });
}

test("a linked outside wallet this browser cannot name is never asked of Slush; once remembered, its own app signs", async (t) => {
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  } });
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const slush = walletFixture(SLUSH_WALLET_NAME);
  // Nightly lists no accounts to a site until it connects.
  const nightly = walletFixture("Nightly", true, "test:nightly");
  t.after(async () => { await socialDAppKit().disconnectWallet().catch(() => undefined); nightly.cleanup(); slush.cleanup(); });
  const address = normalizeSuiAddress("0xd");
  const { chains, features, publicKey } = nightly.primary;
  nightly.change([], [new ReadonlyWalletAccount({ address, chains, features, publicKey })]);

  assert.equal(externalWalletApp(address), null);
  await assert.rejects(suiSigningAccount(address, "external"), /sign in with the wallet for this address/);
  assert.equal(slush.connects(), 0);
  assert.equal(nightly.connects(), 0);

  // The Settings link flow remembers the app that signed the link.
  rememberWallet(address, nightly.uiWallet);
  assert.equal(externalWalletApp(address), "Nightly");
  assert.equal(nightly.connects(), 0);
  assert.equal(normalizeSuiAddress((await suiSigningAccount(address, "external")).address), address);
  assert.equal(socialDAppKit().stores.$connection.get().wallet?.name, "Nightly");
  assert.equal(slush.connects(), 0);
});

test("a Slush address remembered on the web wallet signs with the Slush extension once that replaces it", async (t) => {
  const address = normalizeSuiAddress("0xe");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => key === `blast:social:sign-in:v1:wallet-id:${address}` ? "com.mystenlabs.suiwallet.web" : null,
    setItem: () => undefined,
    removeItem: () => undefined,
  } });
  const slush = walletFixture(SLUSH_WALLET_NAME);
  t.after(async () => { await socialDAppKit().disconnectWallet().catch(() => undefined); slush.cleanup(); Reflect.deleteProperty(globalThis, "localStorage"); });
  const { chains, features, publicKey } = slush.primary;
  slush.change([], [new ReadonlyWalletAccount({ address, chains, features, publicKey })]);

  assert.equal(normalizeSuiAddress((await suiSigningAccount(address)).address), address);
  assert.equal(socialDAppKit().stores.$connection.get().wallet?.name, SLUSH_WALLET_NAME);
});

test("linking in Settings remembers the app that signed, so the Wallets menu names it and signing asks it", async (t) => {
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  } });
  const slush = walletFixture();
  const nightly = walletFixture("Nightly", true, "test:nightly-link");
  t.after(slush.cleanup);
  const address = normalizeSuiAddress("0xd3");
  const { chains, features, publicKey } = nightly.other;
  const newAccount = new ReadonlyWalletAccount({ address, chains, features, publicKey });
  slush.change([slush.primary, newAccount]);
  nightly.change([newAccount]);
  assert.equal(await signedInWith(slush.uiWallet, async () => ADDRESS), ADDRESS);
  const { dappKitWalletAdapter, subscribeLinkWallets } = await import("../social/settings/link-wallet-dapp-kit.ts");
  const { runWalletLink } = await import("../social/settings/link-wallet-flow.ts");
  let choices: readonly LinkWalletChoice[] = [];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const unsubscribe = subscribeLinkWallets((next) => { choices = next; });
  t.mock.timers.tick(WALLET_SETTLE_CAP_MS);
  t.mock.timers.reset();
  t.after(async () => { unsubscribe(); await dappKitWalletAdapter.release?.(); nightly.cleanup(); Reflect.deleteProperty(globalThis, "localStorage"); });

  const choice = choices.find((candidate) => candidate.id === "test:nightly-link");
  assert.ok(choice, "the link sheet lists Nightly");
  const idKey = `blast:social:sign-in:v1:wallet-id:${address}`;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    assert.equal(stored.has(idKey), false, "the preference is empty until Blast accepts the link");
    return input === "/api/social/me/wallets/challenge"
      ? Response.json({ challenge_id: "11111111-1111-4111-8111-111111111111", address, message: "Link me", expires_at_ms: 9 }, { status: 201 })
      : Response.json({ wallet: { address, kind: "external", linked_at_ms: 5 } }, { status: 201 });
  });
  const linked = await runWalletLink({ choice, adapter: dappKitWalletAdapter, getAccessToken: async () => null });
  assert.equal(linked.status, "linked");
  assert.equal(stored.get(idKey), "test:nightly-link");
  assert.equal(stored.get(`blast:social:sign-in:v1:wallet:${address}`), "Nightly");
  assert.equal(stored.get(`blast:social:sign-in:v1:wallet-id:${ADDRESS}`), getWalletUniqueIdentifier(slush.uiWallet));
  await walletCommitSigner(address).signTransaction(bytes);
  assert.deepEqual(nightly.signed, [address, address]);
});

test("a failed Settings link preserves the active account and its Slush authorization", async (t) => {
  const slush = walletFixture();
  t.after(slush.cleanup);
  assert.equal(await signedInWith(slush.uiWallet), ADDRESS);
  slush.remember([slush.primary, slush.other]);
  slush.change([slush.primary, slush.other], [slush.other]);

  const { dappKitWalletAdapter } = await import("../social/settings/link-wallet-dapp-kit.ts");
  const { runWalletLink } = await import("../social/settings/link-wallet-flow.ts");
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { code: "service_unavailable" } }, { status: 503 }));
  const outcome = await runWalletLink({
    choice: { id: getWalletUniqueIdentifier(slush.uiWallet), name: SLUSH_WALLET_NAME, kind: "slush", wallet: slush.uiWallet },
    adapter: dappKitWalletAdapter,
    getAccessToken: async () => null,
  });

  assert.equal(outcome.status, "failed");
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(slush.connects(), 2, "Settings connected before the challenge failed");
  assert.equal(slush.disconnects(), 0, "Settings leaves the origin's authorization in place");
  assert.equal(slush.kit.stores.$connection.get().account?.address, ADDRESS);
  await walletCommitSigner(ADDRESS).signTransaction(bytes);
  assert.deepEqual(slush.signed, [ADDRESS]);
  assert.equal(slush.connects(), 2);
});

for (const status of ["failed", "cancelled", "linked"] as const) {
  test(`Settings link outcome ${status} preserves the signer already chosen for the same address`, async (t) => {
    const signedIn = walletFixture("Signed In Wallet");
    const selected = walletFixture("Selected Wallet");
    t.after(() => { selected.cleanup(); signedIn.cleanup(); });
    assert.equal(await signedInWith(signedIn.uiWallet), ADDRESS);
    const { dappKitWalletAdapter } = await import("../social/settings/link-wallet-dapp-kit.ts");
    const { runWalletLink } = await import("../social/settings/link-wallet-flow.ts");
    const choice = { id: getWalletUniqueIdentifier(selected.uiWallet), name: selected.uiWallet.name, kind: "external", wallet: selected.uiWallet } as const;
    const sign = selected.wallet.features["sui:signPersonalMessage"];
    assert.ok(sign);
    if (status === "cancelled") {
      t.mock.method(sign, "signPersonalMessage", async () => { throw new Error("User rejected the request"); });
    }
    const challenge = { challenge_id: "11111111-1111-4111-8111-111111111111", address: ADDRESS, message: "Link me", expires_at_ms: 9 };
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
      input === "/api/social/me/wallets/challenge"
        ? Response.json(challenge, { status: 201 })
        : status === "failed"
          ? Response.json({ error: { code: "wallet_taken" } }, { status: 409 })
          : Response.json({ wallet: { address: ADDRESS, kind: "external", linked_at_ms: 5 } }, { status: 200 }));

    const outcome = await runWalletLink({ choice, adapter: dappKitWalletAdapter, getAccessToken: async () => null });
    assert.equal(outcome.status, status);
    await walletCommitSigner(ADDRESS).signTransaction(bytes);
    assert.deepEqual(signedIn.signed, [ADDRESS]);
    assert.deepEqual(selected.signed, status === "cancelled" ? [] : [ADDRESS]);
    assert.equal(selected.connects(), 1, "the only connection to the selected provider was for the link proof");
  });
}

test("signing an unlink proof through Settings preserves the previously chosen signer", async (t) => {
  const signedIn = walletFixture("Signed In Wallet");
  const selected = walletFixture("Selected Wallet");
  t.after(() => { selected.cleanup(); signedIn.cleanup(); });
  assert.equal(await signedInWith(signedIn.uiWallet), ADDRESS);
  const { dappKitWalletAdapter } = await import("../social/settings/link-wallet-dapp-kit.ts");
  const proof = await dappKitWalletAdapter.connect({
    id: getWalletUniqueIdentifier(selected.uiWallet), name: selected.uiWallet.name, kind: "external", wallet: selected.uiWallet,
  });
  await proof.sign(new TextEncoder().encode("Unlink me"));
  await walletCommitSigner(ADDRESS).signTransaction(bytes);
  assert.deepEqual(signedIn.signed, [ADDRESS]);
  assert.deepEqual(selected.signed, [ADDRESS]);
});

test("wallets with the same name reconnect by the saved wallet ID", async (t) => {
  const first = walletFixture("Shared Wallet", true, "test:first");
  const chosen = walletFixture("Shared Wallet", true, "test:chosen");
  const address = normalizeSuiAddress("0xc");
  const { chains, features, publicKey } = chosen.primary;
  const account = new ReadonlyWalletAccount({ address, chains, features, publicKey });
  chosen.change([account]);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => key === `blast:social:sign-in:v1:wallet-id:${address}` ? "test:chosen" : null,
  } });
  t.after(async () => {
    await chosen.kit.disconnectWallet();
    chosen.cleanup();
    first.cleanup();
    Reflect.deleteProperty(globalThis, "localStorage");
  });

  await walletCommitSigner(address).signTransaction(bytes);
  assert.deepEqual(chosen.signed, [address]);
  assert.equal(first.connects(), 0);
});

test("closing the switcher stops listening for wallet changes", (t) => {
  let changes = 0;
  const unsubscribe = subscribeExternalWalletApps(() => { changes++; });
  t.after(unsubscribe);
  assert.equal(changes, 1);
  const app = walletFixture("Switcher test");
  unsubscribe();
  const before = changes;
  app.cleanup();
  assert.ok(before > 1);
  assert.equal(changes, before);
});

test("discovery follows wallet registration and removal and skips wallets that cannot sign in", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const available: string[][] = [];
  const unsubscribe = subscribeSuiSignInWallets((wallets) => available.push(wallets.map(({ wallet }) => wallet.name)));
  t.after(unsubscribe);
  const transactionOnly = walletFixture("Transaction-only wallet", false);
  t.after(transactionOnly.cleanup);
  const okx = walletFixture("OKX Wallet");
  t.mock.timers.tick(WALLET_SETTLE_CAP_MS);
  assert.ok(available.at(-1)?.includes("OKX Wallet"));
  assert.ok(!available.at(-1)?.includes("Transaction-only wallet"));
  okx.cleanup();
  assert.ok(!available.at(-1)?.includes("OKX Wallet"));
});

/** A wallet list store like dApp Kit's `$wallets`: it answers at once, then on every change. */
function walletStore() {
  let wallets: readonly UiWallet[] = [];
  const listeners = new Set<(wallets: readonly UiWallet[]) => void>();
  return {
    subscribe(listener: (wallets: readonly UiWallet[]) => void) {
      listeners.add(listener);
      listener(wallets);
      return () => void listeners.delete(listener);
    },
    set(next: readonly UiWallet[]) {
      wallets = next;
      for (const listener of listeners) listener(wallets);
    },
  };
}

/** A registered wallet's real handle, so dApp Kit can read its unique id. */
function uiWallet(t: test.TestContext, id: string, signs = true): UiWallet {
  const f = walletFixture(id, signs, id);
  t.after(f.cleanup);
  return f.uiWallet;
}

function watchChoices(t: test.TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = walletStore();
  const seen: string[][] = [];
  const unsubscribe = subscribeWalletChoices(store, (_wallet, id) => id, (ids) => seen.push([...ids]));
  t.after(unsubscribe);
  return { store, seen, unsubscribe };
}

test("the wallet list shows once it stops changing, with the Slush web wallet last and non-signing wallets skipped", (t) => {
  const { store, seen } = watchChoices(t);
  const okx = uiWallet(t, "okx");
  const transactionOnly = uiWallet(t, "transaction-only", false);
  store.set([okx, transactionOnly]);
  t.mock.timers.tick(WALLET_SETTLE_MS - 1);
  store.set([uiWallet(t, SLUSH_WEB_WALLET_ID), okx, transactionOnly]);
  t.mock.timers.tick(WALLET_SETTLE_MS - 1);
  assert.deepEqual(seen, [], "no list while wallets are still registering");
  t.mock.timers.tick(1);
  assert.deepEqual(seen, [["okx", SLUSH_WEB_WALLET_ID]]);
  store.set([okx]);
  assert.deepEqual(seen.at(-1), ["okx"], "later changes arrive at once");
});

test("with the Slush extension installed the list shows after the settle window, not the cap", (t) => {
  const { store, seen } = watchChoices(t);
  store.set([uiWallet(t, "slush-extension")]);
  t.mock.timers.tick(WALLET_SETTLE_MS);
  assert.deepEqual(seen, [["slush-extension"]]);
  store.set([uiWallet(t, "slush-extension"), uiWallet(t, "nightly")]);
  assert.equal(seen.at(-1)?.length, 2, "a wallet that registers late joins the list");
});

test("an extension that replaces the Slush web wallet inside the window never shows the web wallet", (t) => {
  const { store, seen } = watchChoices(t);
  store.set([uiWallet(t, SLUSH_WEB_WALLET_ID)]);
  t.mock.timers.tick(WALLET_SETTLE_MS - 1);
  store.set([uiWallet(t, "slush-extension")]);
  t.mock.timers.tick(WALLET_SETTLE_MS);
  assert.deepEqual(seen, [["slush-extension"]]);
});

test("an empty or ever-changing wallet list still shows by the cap", (t) => {
  const { seen } = watchChoices(t);
  t.mock.timers.tick(WALLET_SETTLE_CAP_MS - 1);
  assert.deepEqual(seen, []);
  t.mock.timers.tick(1);
  assert.deepEqual(seen, [[]]);
});

test("unsubscribing before the list settles calls back nothing", (t) => {
  const { store, seen, unsubscribe } = watchChoices(t);
  store.set([uiWallet(t, "nightly")]);
  unsubscribe();
  t.mock.timers.tick(WALLET_SETTLE_CAP_MS);
  assert.deepEqual(seen, []);
});

test("a refused storage write keeps the latest wallet choice for this page", async (t) => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: () => "Scallop Wallet",
    setItem: () => { throw new Error("Storage is full"); },
  } });
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const f = walletFixture("Nightly");
  t.after(async () => { await f.kit.disconnectWallet(); f.cleanup(); });
  const signer = suiWalletSigner(f.uiWallet, onlyAddress);
  await signer.connect();
  signer.remember?.();
  await signer.disconnect();
  await walletCommitSigner(ADDRESS).signTransaction(bytes);
  assert.equal(f.kit.stores.$connection.get().wallet?.name, "Nightly");
  assert.deepEqual(f.signed, [ADDRESS]);
});

test("a wallet linked in another browser signs with the installed wallet that authorized it, then keeps that choice", async (t) => {
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  } });
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const f = walletFixture("Nightly");
  t.after(async () => { await f.kit.disconnectWallet(); f.cleanup(); });
  // Nothing saved for the address here: before, only Slush was tried, and Slush is not installed.
  const address = normalizeSuiAddress("0xd1");
  const { chains, features, publicKey } = f.primary;
  f.change([new ReadonlyWalletAccount({ address, chains, features, publicKey })]);
  assert.equal(externalWalletApp(address), "Nightly");
  assert.equal(f.connects(), 0);
  assert.equal(stored.size, 0);
  await walletCommitSigner(address).signTransaction(bytes);
  assert.deepEqual(f.signed, [address]);
  assert.equal(stored.get(`blast:social:sign-in:v1:wallet-id:${address}`), getWalletUniqueIdentifier(f.uiWallet));
});

test("discovery keeps signing with the connected wallet when another installed wallet also lists the address", async (t) => {
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  } });
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const first = walletFixture("Shared Key A", true, "test:shared-a");
  const connected = walletFixture("Shared Key B", true, "test:shared-b");
  t.after(async () => { await connected.kit.disconnectWallet(); connected.cleanup(); first.cleanup(); });
  const address = normalizeSuiAddress("0xd2");
  for (const each of [first, connected]) {
    const { chains, features, publicKey } = each.primary;
    each.change([new ReadonlyWalletAccount({ address, chains, features, publicKey })]);
  }
  await connected.kit.connectWallet({ wallet: connected.uiWallet });
  const before = first.connects();
  await walletCommitSigner(address).signTransaction(bytes);
  assert.deepEqual(connected.signed, [address]);
  assert.equal(first.connects(), before);
  assert.equal(stored.get(`blast:social:sign-in:v1:wallet-id:${address}`), "test:shared-b");
});

test("each Settings proof stays with its account while another proof connects", async (t) => {
  const wallet = walletFixture("Proof Wallet");
  t.after(wallet.cleanup);
  const { dappKitWalletAdapter } = await import("../social/settings/link-wallet-dapp-kit.ts");
  const choice = { id: getWalletUniqueIdentifier(wallet.uiWallet), name: wallet.uiWallet.name, kind: "external", wallet: wallet.uiWallet } as const;

  const first = await dappKitWalletAdapter.connect(choice);
  wallet.change([wallet.other, wallet.primary]);
  const second = await dappKitWalletAdapter.connect(choice);
  await Promise.all([first.sign(bytes), second.sign(bytes)]);
  assert.deepEqual(wallet.signed, [ADDRESS, OTHER]);

  wallet.change([wallet.other]);
  await assert.rejects(first.sign(bytes), /no authorized mainnet account/);
  assert.deepEqual(wallet.signed, [ADDRESS, OTHER]);
});

test("a cached Settings choice connects the same wallet after its account list changes", async (t) => {
  const wallet = walletFixture("Updated Wallet");
  t.after(wallet.cleanup);
  const { dappKitWalletAdapter } = await import("../social/settings/link-wallet-dapp-kit.ts");
  const id = getWalletUniqueIdentifier(wallet.uiWallet);
  const cached = { id, name: wallet.uiWallet.name, kind: "external", wallet: wallet.uiWallet } as const;

  wallet.change([wallet.other]);
  const current = wallet.kit.stores.$wallets.get().find((candidate) => getWalletUniqueIdentifier(candidate) === id);
  assert.ok(current);
  assert.notEqual(current, cached.wallet, "the registry issued a new snapshot");
  const connected = await dappKitWalletAdapter.connect(cached);
  assert.equal(connected.address, OTHER);
  await connected.sign(bytes);
  assert.deepEqual(wallet.signed, [OTHER]);
});

test("Settings cannot sign with a replacement for the wallet registration picked", async (t) => {
  const wallet = walletFixture("Proof Wallet");
  const { dappKitWalletAdapter } = await import("../social/settings/link-wallet-dapp-kit.ts");
  const { WalletNotInstalledError } = await import("../social/settings/link-wallet-flow.ts");
  const choice = { id: getWalletUniqueIdentifier(wallet.uiWallet), name: wallet.uiWallet.name, kind: "external", wallet: wallet.uiWallet } as const;
  const connected = await dappKitWalletAdapter.connect(choice);
  wallet.cleanup();

  const replacement = walletFixture("Proof Wallet");
  t.after(replacement.cleanup);
  await assert.rejects(connected.sign(bytes), WalletNotInstalledError);
  await assert.rejects(dappKitWalletAdapter.connect(choice), WalletNotInstalledError);
  assert.deepEqual(wallet.signed, []);
  assert.equal(replacement.connects(), 0);
});

test("the address the visitor picks is the one that signs, and a cancel asks for no signature", async (t) => {
  const f = walletFixture();
  t.after(async () => { await f.kit.disconnectWallet(); f.cleanup(); });
  f.change([f.primary, f.other]);
  const asked: (readonly string[])[] = [];
  const signer = suiWalletSigner(f.uiWallet, async (addresses) => { asked.push(addresses); return OTHER; });
  assert.equal(await signer.connect(), OTHER);
  assert.deepEqual(asked, [[ADDRESS, OTHER]]);
  await signer.signPersonalMessage("challenge");
  assert.deepEqual(f.signed, [OTHER]);
  await assert.rejects(suiWalletSigner(f.uiWallet, async () => null).connect(), /rejected/);
  const revoked = suiWalletSigner(f.uiWallet, async () => { f.change([f.primary]); return OTHER; });
  await assert.rejects(revoked.connect(), /no longer shares/);
  assert.deepEqual(f.signed, [OTHER]);
});

test("a refused sign-in with another wallet app keeps the app remembered before", async (t) => {
  const { signInWithWallet } = await import("./wallet-sign-in-client.ts");
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  } });
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const before = walletFixture("Nightly");
  const other = walletFixture("OKX Wallet");
  t.after(() => { before.cleanup(); other.cleanup(); });
  await signedInWith(before.uiWallet);
  const remembered = () => stored.get(`blast:social:sign-in:v1:wallet-id:${ADDRESS}`);
  assert.equal(remembered(), getWalletUniqueIdentifier(before.uiWallet));
  const refused = async (path: RequestInfo | URL) => String(path).endsWith("challenge")
    ? Response.json({ challenge_id: "00000000-0000-4000-8000-000000000001", message: "Sign in to Blast", expires_at_ms: 100 })
    : Response.json({ error: { code: "wallet_proof_invalid" } }, { status: 400 });
  assert.equal(await signInWithWallet(suiWalletSigner(other.uiWallet, onlyAddress), refused), "failed");
  assert.equal(remembered(), getWalletUniqueIdentifier(before.uiWallet));
});

const signInRoutes = (requests: string[]) => async (path: RequestInfo | URL, init?: RequestInit) => {
  requests.push(`${String(path).split("/").at(-1)} ${JSON.parse(String(init?.body)).address}`);
  return String(path).endsWith("challenge")
    ? Response.json({ challenge_id: "00000000-0000-4000-8000-000000000001", message: "Sign in to Blast", expires_at_ms: 100 })
    : new Response(null, { status: 201 });
};

test("the second shared address is the one challenged, signed with and proved (#346)", async (t) => {
  const { signInWithWallet } = await import("./wallet-sign-in-client.ts");
  const f = walletFixture();
  t.after(async () => { await f.kit.disconnectWallet(); f.cleanup(); });
  f.change([f.primary, f.other]);
  const requests: string[] = [];
  assert.equal(await signInWithWallet(suiWalletSigner(f.uiWallet, async () => OTHER), signInRoutes(requests)), "signed-in");
  assert.deepEqual(f.signed, [OTHER]);
  assert.deepEqual(requests.map((request) => request.split(" ")[1]), [OTHER, OTHER]);
});

test("an address the wallet stops sharing during approval is not signed in, and the live connection stays (#346)", async (t) => {
  const { signInWithWallet } = await import("./wallet-sign-in-client.ts");
  const f = walletFixture();
  t.after(async () => { await f.kit.disconnectWallet(); f.cleanup(); });
  f.change([f.primary, f.other]);
  f.whileApproving(() => f.change([f.primary]));
  const requests: string[] = [];
  assert.equal(await signInWithWallet(suiWalletSigner(f.uiWallet, async () => OTHER), signInRoutes(requests), undefined, true), "failed");
  assert.deepEqual(requests, [`challenge ${OTHER}`], "the discarded signature is never sent");
  assert.equal(f.disconnects(), 0);
});
