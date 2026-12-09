import assert from "node:assert/strict";
import test from "node:test";

import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";

import type { WalletAdapter } from "./link-wallet-flow.ts";
import type { UnlinkAttempt } from "./use-unlink-wallet.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { UNLINK_MESSAGES, useUnlinkWallet } = await import("./use-unlink-wallet.ts");

const wallet: SocialAccountWallet = { address: `0x${"ab".repeat(32)}`, kind: "slush", linked_at_ms: 1 };
const account: SocialMeAccount = {
  account_id: "00000000-0000-4000-8000-000000000001",
  kind: "new",
  callsign: "first",
  display_name: null,
  avatar_url: null,
  x_handle: null,
  verified: false,
  onboarding: { shown: true, completed: true },
  privacy: "public",
  sharing_since_ms: null,
  wallets: [wallet],
};

const challenge = { challenge_id: "11111111-1111-4111-8111-111111111111", address: wallet.address, message: "Sign me", expires_at_ms: 9 };

/** A Slush stand-in: connects as `address` and signs with `sign`. */
function slush(address = wallet.address, sign: (message: Uint8Array) => Promise<string> = async () => "sig"): WalletAdapter {
  return { connect: async () => ({ address, sign }) };
}

test("a pending Slush unlink cannot sign out an account that took over the session", async (t) => {
  let answer!: (response: Response) => void;
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === "/api/social/me/wallets/challenge") return Promise.resolve(Response.json(challenge, { status: 201 }));
    assert.equal(input, "/api/social/me/wallets");
    assert.equal(init?.method, "DELETE");
    return new Promise<Response>((resolve) => { answer = resolve; });
  });
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });

  let signOuts = 0;
  let unlink!: ReturnType<typeof useUnlinkWallet>;
  function Probe({ owner }: { owner: SocialMeAccount }) {
    unlink = useUnlinkWallet({
      account: owner,
      getTokenSource: () => async () => "viewer-token",
      refresh: () => undefined,
      signOut: async () => { signOuts += 1; },
      privyViewer: false,
      loadAdapter: async () => slush(),
    });
    return null;
  }
  function show(owner: SocialMeAccount) {
    root.render(
      <SocialViewerProvider signedIn sessionPending accountId={owner.account_id} sessionIdentity={owner.callsign}>
        <Probe owner={owner} />
      </SocialViewerProvider>,
    );
  }

  await act(async () => { show(account); });
  await act(async () => { unlink.open(wallet); });
  let confirmed!: Promise<string | null>;
  await act(async () => { confirmed = unlink.confirm(); });
  assert.equal(typeof answer, "function", "the unlink request is in flight");
  await act(async () => { show({ ...account, account_id: "00000000-0000-4000-8000-000000000002", callsign: "second" }); });
  await act(async () => {
    answer(Response.json({ account_deleted: true, signed_out: true }));
    assert.equal(await confirmed, null);
  });
  assert.equal(signOuts, 0);
});

test("unlinking the only listed wallet confirms the close only for a wallet viewer", async (t) => {
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  const seen: Record<string, boolean | undefined> = {};
  for (const privyViewer of [false, true]) {
    let unlink!: ReturnType<typeof useUnlinkWallet>;
    function Probe() {
      unlink = useUnlinkWallet({ account, getTokenSource: () => undefined, refresh: () => undefined, privyViewer, loadAdapter: async () => slush() });
      return null;
    }
    await act(async () => { root.render(<Probe key={String(privyViewer)} />); });
    await act(async () => { unlink.open(wallet); });
    seen[String(privyViewer)] = unlink.target?.deleteAccount;
  }
  assert.deepEqual(seen, { false: true, true: false });
});
test("the server's sign-in flag decides the close over the viewer's session", async (t) => {
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  const seen: Record<string, boolean | undefined> = {};
  // A wallet session on an X account keeps it; a Privy viewer of a wallet-only account cannot happen, so the flag wins either way.
  for (const [flag, privyViewer] of [[true, false], [false, true]] as const) {
    let unlink!: ReturnType<typeof useUnlinkWallet>;
    function Probe() {
      unlink = useUnlinkWallet({ account: { ...account, x_or_google_sign_in: flag }, getTokenSource: () => undefined, refresh: () => undefined, privyViewer, loadAdapter: async () => slush() });
      return null;
    }
    await act(async () => { root.render(<Probe key={String(flag)} />); });
    await act(async () => { unlink.open(wallet); });
    seen[String(flag)] = unlink.target?.deleteAccount;
  }
  assert.deepEqual(seen, { true: false, false: true });
});

test("unlink signs the challenge first and nothing is removed when signing fails", async (t) => {
  const cases: ReadonlyArray<readonly [string, WalletAdapter, number | null, string]> = [
    ["other wallet", slush(`0x${"cd".repeat(32)}`), null, "Switch Slush to"],
    ["cancelled", slush(wallet.address, async () => { throw new Error("User rejected the request"); }), null, UNLINK_MESSAGES.cancelled],
    ["bad signature", slush(), 400, UNLINK_MESSAGES.invalid],
  ];
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  for (const [name, adapter, deleteStatus, expected] of cases) {
    const deletes: unknown[] = [];
    const mock = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === "/api/social/me/wallets/challenge") return Response.json(challenge, { status: 201 });
      deletes.push(JSON.parse(String(init?.body)));
      return Response.json({ error: { code: "invalid_signature", message: "x" } }, { status: deleteStatus ?? 500 });
    });
    let unlink!: ReturnType<typeof useUnlinkWallet>;
    function Probe() {
      unlink = useUnlinkWallet({ account, getTokenSource: () => async () => "viewer-token", refresh: () => undefined, privyViewer: true, loadAdapter: async () => adapter });
      return null;
    }
    await act(async () => { root.render(<Probe key={name} />); });
    await act(async () => { unlink.open(wallet); });
    let message: string | null = null;
    await act(async () => { message = await unlink.confirm(); });
    assert.ok(message && String(message).includes(expected), `${name}: ${message}`);
    if (deleteStatus === null) assert.deepEqual(deletes, [], `${name}: nothing is sent`);
    else assert.deepEqual(deletes, [{ account_id: account.account_id, address: wallet.address, confirm_account_deletion: false, challenge_id: challenge.challenge_id, message: challenge.message, signature: "sig" }]);
    mock.mock.restore();
  }
});

test("unlink connects the wallet's own app and names it", async (t) => {
  const nightly: SocialAccountWallet = { ...wallet, app: "Nightly" };
  const connected: [string, string | undefined][] = [];
  const adapter: WalletAdapter = {
    connect: async (name, address) => { connected.push([name, address]); return { address: `0x${"cd".repeat(32)}`, sign: async () => "sig" }; },
  };
  t.mock.method(globalThis, "fetch", async () => Response.json(challenge, { status: 201 }));
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  let unlink!: ReturnType<typeof useUnlinkWallet>;
  function Probe() {
    unlink = useUnlinkWallet({ account: { ...account, wallets: [nightly] }, getTokenSource: () => async () => "viewer-token", refresh: () => undefined, privyViewer: true, loadAdapter: async () => adapter });
    return null;
  }
  await act(async () => { root.render(<Probe />); });
  await act(async () => { unlink.open(nightly); });
  assert.equal(unlink.target?.app, "Nightly");
  let message: string | null = null;
  await act(async () => { message = await unlink.confirm(); });
  assert.deepEqual(connected, [["Nightly", wallet.address]]);
  assert.ok(String(message).startsWith("Switch Nightly to"), String(message));
});

test("a refused unlink challenge explains itself and reloads a changed list", async (t) => {
  const cases = [
    ["changed", { code: "wallet_unlink_changed", message: "x" }, null, 1],
    ["rate limited", { code: "rate_limited", message: "x", retry_after_seconds: 120 }, "Try again in 2 min", 0],
  ] as const;
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  for (const [name, error, expected, refreshes] of cases) {
    const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ error }, { status: name === "changed" ? 409 : 429, headers: name === "changed" ? {} : { "retry-after": "120" } }));
    let refreshed = 0;
    let unlink!: ReturnType<typeof useUnlinkWallet>;
    function Probe() {
      unlink = useUnlinkWallet({ account, getTokenSource: () => async () => "viewer-token", refresh: () => { refreshed += 1; }, privyViewer: true, loadAdapter: async () => slush() });
      return null;
    }
    await act(async () => { root.render(<Probe key={name} />); });
    await act(async () => { unlink.open(wallet); });
    let message: string | null = null;
    await act(async () => { message = await unlink.confirm(); });
    if (expected === null) assert.equal(message, null, name);
    else assert.ok(String(message).includes(expected), `${name}: ${message}`);
    assert.equal(refreshed, refreshes, name);
    mock.mock.restore();
  }
});

/** Mounts the hook for `owner`, answering the challenge and counting each DELETE. */
async function mountUnlink(t: import("node:test").TestContext, owner: SocialMeAccount, adapter: WalletAdapter) {
  const deletes: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === "/api/social/me/wallets/challenge") return Response.json({ ...challenge, address: owner.wallets[0]!.address }, { status: 201 });
    deletes.push(JSON.parse(String(init?.body)));
    return Response.json({ account_deleted: false, signed_out: false });
  });
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  let loads = 0;
  const state = { deletes, loads: () => loads, unlink: null as unknown as ReturnType<typeof useUnlinkWallet> };
  function Probe() {
    state.unlink = useUnlinkWallet({ account: owner, getTokenSource: () => async () => "viewer-token", refresh: () => undefined, privyViewer: true, loadAdapter: async () => { loads += 1; return adapter; } });
    return null;
  }
  await act(async () => { root.render(<Probe />); });
  await act(async () => { state.unlink.open(owner.wallets[0]!); });
  return state;
}

test("an external wallet with no recorded app unlinks through the app the person picks", async (t) => {
  const external: SocialAccountWallet = { address: `0x${"12".repeat(32)}`, kind: "external", linked_at_ms: 3 };
  const connected: [string, string | undefined][] = [];
  let as = external.address;
  const adapter: WalletAdapter = { connect: async (name, address) => { connected.push([name, address]); return { address: as, sign: async () => "sig" }; } };
  const state = await mountUnlink(t, { ...account, wallets: [external, wallet] }, adapter);
  assert.equal(state.unlink.target?.app, null);

  let message: string | null = null;
  await act(async () => { message = await state.unlink.confirm(); });
  assert.ok(String(message).includes(UNLINK_MESSAGES.noApp), String(message));
  assert.equal(state.loads(), 0);

  as = wallet.address;
  await act(async () => { message = await state.unlink.confirm("Nightly", { cancelled: false, sending: false }); });
  assert.ok(String(message).startsWith("Switch Nightly to "), String(message));
  assert.equal(state.deletes.length, 0);

  as = external.address;
  let sends = 0;
  const attempt: UnlinkAttempt = { cancelled: false, sending: false, onSend: () => { sends += 1; } };
  await act(async () => { message = await state.unlink.confirm("Nightly", attempt); });
  assert.equal(message, null);
  assert.deepEqual(connected.at(-1), ["Nightly", external.address]);
  assert.equal(state.deletes.length, 1);
  assert.deepEqual([attempt.sending, sends], [true, 1]);
});

test("a dismissed unlink sends nothing and releases the wallet it connected", async (t) => {
  for (const stage of ["connect", "sign"] as const) {
    const attempt: UnlinkAttempt = { cancelled: false, sending: false, onSend: () => assert.fail("nothing is sent") };
    let signed = 0;
    let released = 0;
    const adapter: WalletAdapter = {
      connect: async () => {
        if (stage === "connect") attempt.cancelled = true;
        return { address: wallet.address, sign: async () => { signed += 1; attempt.cancelled = true; return "sig"; } };
      },
      release: async () => { released += 1; },
    };
    const state = await mountUnlink(t, account, adapter);
    let message: string | null = "pending";
    await act(async () => { message = await state.unlink.confirm(undefined, attempt); });
    assert.equal(message, null, stage);
    assert.deepEqual([state.deletes.length, signed, released, attempt.sending], [0, stage === "sign" ? 1 : 0, 1, false], stage);
    t.mock.restoreAll();
  }
});

test("an unlink dismissed while an earlier run's release finishes never opens the wallet", async (t) => {
  const { LINK_WALLETS, WalletNotInstalledError, runWalletLink } = await import("./link-wallet-flow.ts");
  let finishRelease!: () => void;
  const releasing = new Promise<void>((resolve) => { finishRelease = resolve; });
  const earlier = runWalletLink({
    choice: LINK_WALLETS[0]!,
    adapter: { connect: async () => { throw new WalletNotInstalledError("Slush"); }, release: () => releasing },
    getAccessToken: async () => "tok",
  });
  let connects = 0;
  const adapter: WalletAdapter = {
    connect: async () => { connects += 1; throw new Error("the wallet must not open"); },
    release: async () => {},
  };
  const state = await mountUnlink(t, account, adapter);
  const attempt: UnlinkAttempt = { cancelled: false, sending: false };
  let confirming!: Promise<string | null>;
  await act(async () => {
    confirming = state.unlink.confirm(undefined, attempt);
    for (let tick = 0; tick < 5; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  });
  attempt.cancelled = true;
  finishRelease();
  await act(async () => { await Promise.all([confirming, earlier]); });
  assert.deepEqual([connects, state.deletes.length], [0, 0]);
});
