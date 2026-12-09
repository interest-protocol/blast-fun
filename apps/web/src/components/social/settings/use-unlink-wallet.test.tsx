import assert from "node:assert/strict";
import test from "node:test";

import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";

import type { WalletAdapter } from "./link-wallet-flow.ts";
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
  const connected: string[] = [];
  const adapter: WalletAdapter = {
    connect: async (name: string) => { connected.push(name); return { address: `0x${"cd".repeat(32)}`, sign: async () => "sig" }; },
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
  assert.deepEqual(connected, ["Nightly"]);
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
