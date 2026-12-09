import assert from "node:assert/strict";
import test from "node:test";

import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";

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

test("a pending Slush unlink cannot sign out an account that took over the session", async (t) => {
  let answer!: (response: Response) => void;
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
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
      leaveWallet: async () => { signOuts += 1; },
      privyViewer: false,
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
      unlink = useUnlinkWallet({ account, getTokenSource: () => undefined, refresh: () => undefined, privyViewer });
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
      unlink = useUnlinkWallet({ account: { ...account, x_or_google_sign_in: flag }, getTokenSource: () => undefined, refresh: () => undefined, privyViewer });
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
  t.mock.method(globalThis, "fetch", async () => Response.json({ account_deleted: false, signed_out: true }));
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  const kept = () => JSON.parse(window.sessionStorage.getItem("blast:toast-after-reload") ?? "null")?.message ?? null;
  const second: SocialAccountWallet = { address: `0x${"cd".repeat(32)}`, kind: "external", linked_at_ms: 2 };
  const owner = { ...account, wallets: [wallet, second] };

  let leave: (beforeReload?: (landsSignedIn: boolean) => void) => Promise<void> = async () => undefined;
  let unlink!: ReturnType<typeof useUnlinkWallet>;
  function Probe() {
    unlink = useUnlinkWallet({ account: owner, getTokenSource: () => async () => "viewer-token", refresh: () => undefined, leaveWallet: (before) => leave(before), privyViewer: false });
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
  await act(async () => { unlink.open(second); });
  await act(async () => { assert.equal(await unlink.confirm(), null); });
  assert.equal(kept(), null, "no line waits for a reload that did not happen");
});
