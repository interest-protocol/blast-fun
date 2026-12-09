import assert from "node:assert/strict";
import test from "node:test";

import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";

import type { WalletAdapter } from "./link-wallet-flow.ts";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { useUnlinkWallet } = await import("./use-unlink-wallet.ts");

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
const challengeId = "11111111-1111-4111-8111-111111111111";

/** A wallet app that connects whichever account `holder` names and signs anything. */
function walletOn(holder: { address: string }): () => Promise<WalletAdapter> {
  return async () => ({ connect: async () => ({ address: holder.address, sign: async () => "sig" }) });
}

/** Answers the unlink challenge with `challenge` and sends each DELETE body to `unlink`. */
function mockSocial(
  t: import("node:test").TestContext,
  unlink: (body: Record<string, unknown>) => Response | Promise<Response>,
  challenge: (address: string) => Response = (address) =>
    Response.json({ challenge_id: challengeId, address, message: "Unlink me", expires_at_ms: 9 }, { status: 201 }),
) {
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    if (input === "/api/social/me/wallets/challenge") {
      assert.equal(body.purpose, "unlink");
      return challenge(String(body.address));
    }
    assert.equal(input, "/api/social/me/wallets");
    assert.equal(init?.method, "DELETE");
    return unlink(body);
  });
}

const noWallet = async (): Promise<WalletAdapter> => { throw new Error("no wallet in this test"); };

test("a pending Slush unlink cannot sign out an account that took over the session", async (t) => {
  let answer!: (response: Response) => void;
  let sent: Record<string, unknown> | undefined;
  mockSocial(t, (body) => {
    sent = body;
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
      leaveWallet: async () => { signOuts += 1; },
      privyViewer: false,
      loadAdapter: walletOn(wallet),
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
  assert.deepEqual(
    { challenge_id: sent?.challenge_id, message: sent?.message, signature: sent?.signature },
    { challenge_id: challengeId, message: "Unlink me", signature: "sig" },
    "the DELETE carries the wallet's signature over the server's message",
  );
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
      unlink = useUnlinkWallet({ account, getTokenSource: () => undefined, refresh: () => undefined, privyViewer, loadAdapter: noWallet });
      return null;
    }
    await act(async () => { root.render(<Probe key={String(privyViewer)} />); });
    await act(async () => { unlink.open(wallet); });
    seen[String(privyViewer)] = unlink.target?.deleteAccount;
    // Without the server's flag the close is only possible, so the button keeps its unlink wording.
    assert.equal(unlink.target?.closesAccount, false);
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
      unlink = useUnlinkWallet({ account: { ...account, x_or_google_sign_in: flag }, getTokenSource: () => undefined, refresh: () => undefined, privyViewer, loadAdapter: noWallet });
      return null;
    }
    await act(async () => { root.render(<Probe key={String(flag)} />); });
    await act(async () => { unlink.open(wallet); });
    seen[String(flag)] = unlink.target?.deleteAccount;
    assert.equal(unlink.target?.closesAccount, !flag);
  }
  assert.deepEqual(seen, { true: false, false: true });
});

test("unlinking this tab's own wallet keeps its line for the reloaded page, and drops it when leaving fails", async (t) => {
  mockSocial(t, () => Response.json({ account_deleted: false, signed_out: true }));
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  const kept = () => JSON.parse(window.sessionStorage.getItem("blast:toast-after-reload") ?? "null")?.message ?? null;
  const second: SocialAccountWallet = { address: `0x${"cd".repeat(32)}`, kind: "external", linked_at_ms: 2 };
  const owner = { ...account, wallets: [wallet, second] };
  const connected = { address: wallet.address };

  let leave: (beforeReload?: (landsSignedIn: boolean) => void) => Promise<void> = async () => undefined;
  let unlink!: ReturnType<typeof useUnlinkWallet>;
  function Probe() {
    unlink = useUnlinkWallet({ account: owner, getTokenSource: () => async () => "viewer-token", refresh: () => undefined, leaveWallet: (before) => leave(before), privyViewer: false, loadAdapter: walletOn(connected) });
    return null;
  }
  await act(async () => {
    root.render(
      <SocialViewerProvider signedIn accountId={owner.account_id} sessionIdentity="wallet">
        <Probe />
      </SocialViewerProvider>,
    );
  });

  leave = async (before) => { before?.(false); };
  await act(async () => { unlink.open(wallet); });
  await act(async () => { assert.equal(await unlink.confirm(), null); });
  assert.equal(kept(), "Slush unlinked. Sign in to keep trading.", "a tab that lands signed out is told to sign in");
  window.sessionStorage.clear();

  leave = async (before) => { before?.(true); throw new Error("stuck"); };
  connected.address = second.address;
  await act(async () => { unlink.open(second); });
  await act(async () => { assert.equal(await unlink.confirm(), null); });
  assert.equal(kept(), null, "no line waits for a reload that did not happen");
});

test("an unlink the wallet or server refuses says why and unlinks nothing", async (t) => {
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  const refusal = (status: number, code: string) => Response.json({ error: { code } }, { status });
  const rejected = Object.assign(new Error("User rejected the request."), { code: 4001 });

  async function attempt(
    name: string,
    loadAdapter: () => Promise<WalletAdapter>,
    answerDelete: (body: Record<string, unknown>) => Response,
    challenge?: (address: string) => Response,
  ): Promise<{ result: string | null; refreshes: number; deletes: number }> {
    let refreshes = 0;
    let deletes = 0;
    t.mock.restoreAll();
    mockSocial(t, (body) => { deletes += 1; return answerDelete(body); }, challenge);
    let unlink!: ReturnType<typeof useUnlinkWallet>;
    function Probe() {
      unlink = useUnlinkWallet({ account, getTokenSource: () => async () => "viewer-token", refresh: () => { refreshes += 1; }, privyViewer: false, loadAdapter });
      return null;
    }
    await act(async () => {
      root.render(
        <SocialViewerProvider signedIn accountId={account.account_id} sessionIdentity="wallet">
          <Probe key={name} />
        </SocialViewerProvider>,
      );
    });
    await act(async () => { unlink.open(wallet); });
    let result!: string | null;
    await act(async () => { result = await unlink.confirm(); });
    return { result, refreshes, deletes };
  }
  const never = () => { throw new Error("no DELETE expected"); };

  const other = await attempt("other", walletOn({ address: `0x${"ef".repeat(32)}` }), never);
  assert.ok(other.result?.startsWith("Switch Slush to "), other.result ?? "null");

  const cancelled = await attempt("cancelled", async () => ({ connect: async () => { throw rejected; } }), never);
  assert.ok(cancelled.result?.startsWith("Signing was cancelled."), cancelled.result ?? "null");

  const limited = await attempt("limited", walletOn(wallet), never, () => refusal(429, "rate_limited"));
  assert.ok(limited.result?.startsWith("Too many tries."), limited.result ?? "null");

  const invalid = await attempt("invalid", walletOn(wallet), () => refusal(400, "invalid_signature"));
  assert.ok(invalid.result?.startsWith("That signature didn't match the wallet."), invalid.result ?? "null");

  const changed = await attempt("changed", walletOn(wallet), () => refusal(409, "wallet_unlink_changed"));
  assert.deepEqual(changed, { result: null, refreshes: 1, deletes: 1 }, "a changed list reloads and closes the sheet");
});
