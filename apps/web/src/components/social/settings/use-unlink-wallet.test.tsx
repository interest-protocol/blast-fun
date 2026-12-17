import assert from "node:assert/strict";
import test from "node:test";

import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";

import { LINK_MESSAGES, WalletNotInstalledError, type LinkWalletChoice, type WalletAdapter } from "./link-wallet-flow.ts";
import { UNLINK_FAILED } from "./settings-model.ts";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

/** The browser wallet a row in the sheet stands for, named `app`. */
function choiceOf(app: string | null | undefined): LinkWalletChoice {
  return { id: app ?? "", name: app ?? "", kind: app === "Slush" ? "slush" : "external" };
}

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { UNLINK_MESSAGES, unlinkNeedsMain, useUnlinkWallet } = await import("./use-unlink-wallet.ts");
const { WALLET_SIGN_IN_STORAGE_KEY } = await import("../../sign-in/wallet-sign-in-client.ts");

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
  await act(async () => { confirmed = unlink.confirm(choiceOf(unlink.target?.app)); });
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
  const second: SocialAccountWallet = { address: `0x${"cd".repeat(32)}`, kind: "external", linked_at_ms: 2, app: "Phantom" };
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
  await act(async () => { assert.equal(await unlink.confirm(choiceOf(unlink.target?.app)), null); });
  assert.equal(kept(), "Slush unlinked. Sign in to keep trading.", "a tab that lands signed out is told to sign in");
  window.sessionStorage.clear();

  leave = async (before) => { before?.(true); throw new Error("stuck"); };
  connected.address = second.address;
  await act(async () => { unlink.open(second); });
  await act(async () => { assert.equal(await unlink.confirm(choiceOf(unlink.target?.app)), null); });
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
    target: SocialAccountWallet = wallet,
    picked?: string,
    unlinkAttempt?: { cancelled: boolean; sending: boolean; onSend?(): void },
  ): Promise<{ result: string | null; refreshes: number; deletes: number; opened: ReturnType<typeof useUnlinkWallet>["target"] }> {
    let refreshes = 0;
    let deletes = 0;
    t.mock.restoreAll();
    mockSocial(t, (body) => { deletes += 1; return answerDelete(body); }, challenge);
    const owner = { ...account, wallets: [target] };
    let unlink!: ReturnType<typeof useUnlinkWallet>;
    function Probe() {
      unlink = useUnlinkWallet({ account: owner, getTokenSource: () => async () => "viewer-token", refresh: () => { refreshes += 1; }, privyViewer: false, loadAdapter });
      return null;
    }
    await act(async () => {
      root.render(
        <SocialViewerProvider signedIn accountId={account.account_id} sessionIdentity="wallet">
          <Probe key={name} />
        </SocialViewerProvider>,
      );
    });
    await act(async () => { unlink.open(target); });
    const opened = unlink.target;
    let result!: string | null;
    // The sheet hands over the picked wallet, or the browser's wallet matching the known app.
    const app = picked ?? opened?.app;
    await act(async () => { result = await unlink.confirm(app ? choiceOf(app) : undefined, unlinkAttempt); });
    return { result, refreshes, deletes, opened };
  }
  const never = () => { throw new Error("no DELETE expected"); };

  // Dismissed while the wallet signs: the signature that lands afterwards sends nothing.
  let sends = 0;
  const dismissed = { cancelled: false, sending: false, onSend: () => { sends += 1; } };
  const late = await attempt(
    "dismissed",
    async () => ({ connect: async () => ({ address: wallet.address, sign: async () => { dismissed.cancelled = true; return "sig"; } }) }),
    never,
    undefined,
    wallet,
    undefined,
    dismissed,
  );
  assert.deepEqual({ result: late.result, deletes: late.deletes, sending: dismissed.sending, sends }, { result: null, deletes: 0, sending: false, sends: 0 });
  // Dismissed while the wallet connects: no signature is asked, and a newer flow's connection is not released.
  const early = { cancelled: false, sending: false };
  const steps: string[] = [];
  const connecting = await attempt(
    "dismissed-early",
    async () => ({
      connect: async () => { early.cancelled = true; return { address: wallet.address, sign: async () => { steps.push("sign"); return "sig"; } }; },
      release: async () => { steps.push("release"); },
    }),
    never,
    undefined,
    wallet,
    undefined,
    early,
  );
  assert.deepEqual({ result: connecting.result, deletes: connecting.deletes, steps }, { result: null, deletes: 0, steps: [] });

  const other = await attempt("other", walletOn({ address: `0x${"ef".repeat(32)}` }), never);
  assert.ok(other.result?.startsWith("Switch Slush to "), other.result ?? "null");

  const cancelled = await attempt("cancelled", async () => ({ connect: async () => { throw rejected; } }), never);
  assert.ok(cancelled.result?.startsWith("Signing was cancelled."), cancelled.result ?? "null");

  const limited = await attempt("limited", walletOn(wallet), never, () => refusal(429, "rate_limited"));
  assert.ok(limited.result?.startsWith("Too many tries."), limited.result ?? "null");

  const invalid = await attempt("invalid", walletOn(wallet), () => refusal(400, "invalid_signature"));
  assert.ok(invalid.result?.startsWith("That signature didn't match or has expired."), invalid.result ?? "null");

  const changed = await attempt("changed", walletOn(wallet), () => refusal(409, "wallet_unlink_changed"));
  assert.deepEqual(
    { result: changed.result, refreshes: changed.refreshes, deletes: changed.deletes },
    { result: null, refreshes: 1, deletes: 1 },
    "a changed list reloads and closes the sheet",
  );

  const changedEarly = await attempt("changed-early", walletOn(wallet), never, () => refusal(409, "wallet_unlink_changed"));
  assert.deepEqual(
    { result: changedEarly.result, refreshes: changedEarly.refreshes, deletes: changedEarly.deletes },
    { result: null, refreshes: 1, deletes: 0 },
    "a changed list at the challenge reloads too",
  );

  const ended = await attempt("ended", walletOn(wallet), never, () => refusal(401, "unauthorized"));
  assert.ok(ended.result?.startsWith("Your session ended. Sign in again."), ended.result ?? "null");

  const limitedLate = await attempt("limited-late", walletOn(wallet), () => refusal(429, "rate_limited"));
  assert.ok(limitedLate.result?.startsWith("Too many tries."), limitedLate.result ?? "null");

  const declined = await attempt(
    "declined",
    async () => ({ connect: async () => ({ address: wallet.address, sign: async () => { throw rejected; } }) }),
    never,
  );
  assert.ok(declined.result?.startsWith("Signing was cancelled."), declined.result ?? "null");

  const missing = await attempt("missing", async () => ({ connect: async ({ name }) => { throw new WalletNotInstalledError(name); } }), never);
  assert.ok(missing.result?.startsWith(LINK_MESSAGES.notInstalled("Slush")), missing.result ?? "null");

  const broken = await attempt("broken", async () => { throw new Error("adapter failed to load"); }, never);
  assert.ok(broken.result?.startsWith(UNLINK_FAILED), broken.result ?? "null");

  let loads = 0;
  const external: SocialAccountWallet = { address: `0x${"12".repeat(32)}`, kind: "external", linked_at_ms: 3 };
  const unnamed = await attempt("unnamed", async () => { loads += 1; return noWallet(); }, never, undefined, external);
  assert.ok(unnamed.result?.startsWith("Pick the wallet app that holds this address"), unnamed.result ?? "null");
  assert.deepEqual({ loads, deletes: unnamed.deletes }, { loads: 0, deletes: 0 }, "a wallet with no known app never reaches a connector unpicked");

  // A wallet linked before its app was recorded unlinks through the app the trader picks, still only from its own address.
  const pickedApps: string[] = [];
  const pickedOther = await attempt(
    "picked-other",
    async () => ({ connect: async ({ name }) => { pickedApps.push(name); return { address: `0x${"ef".repeat(32)}`, sign: async () => "sig" }; } }),
    never,
    undefined,
    external,
    "Nightly",
  );
  assert.ok(pickedOther.result?.startsWith("Switch Nightly to "), pickedOther.result ?? "null");
  assert.equal(pickedOther.deletes, 0);
  // A send that goes out tells the sheet, so Cancel shows as disabled while the DELETE is in flight.
  let sentSends = 0;
  const sent = { cancelled: false, sending: false, onSend: () => { sentSends += 1; } };
  const picked = await attempt(
    "picked",
    async () => ({ connect: async ({ name }) => { pickedApps.push(name); return { address: external.address, sign: async () => "sig" }; } }),
    () => Response.json({ account_deleted: false, signed_out: false }),
    undefined,
    external,
    "Nightly",
    sent,
  );
  assert.deepEqual(
    { result: picked.result, deletes: picked.deletes, app: picked.opened?.app, pickedApps, sending: sent.sending, sentSends },
    { result: null, deletes: 1, app: null, pickedApps: ["Nightly", "Nightly"], sending: true, sentSends: 1 },
    "an app-less wallet unlinks through the picked app",
  );

  const asked: string[] = [];
  window.localStorage.setItem(`${WALLET_SIGN_IN_STORAGE_KEY}:wallet:${external.address}`, "Phantom");
  t.after(() => { window.localStorage.clear(); });
  const remembered = await attempt(
    "remembered",
    async () => ({ connect: async ({ name }) => { asked.push(name); return { address: external.address, sign: async () => "sig" }; } }),
    () => Response.json({ account_deleted: false, signed_out: false }),
    undefined,
    external,
  );
  assert.deepEqual(
    { app: remembered.opened?.app, name: remembered.opened?.name, asked },
    { app: "Phantom", name: "Phantom", asked: ["Phantom"] },
    "an external wallet unlinks through the app this browser remembers",
  );
});

test("the session's signing wallet signs an unlink of another wallet, so a wallet the trader lost can still leave", async (t) => {
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => { root.unmount(); }); });
  const lost: SocialAccountWallet = { address: `0x${"cd".repeat(32)}`, kind: "external", linked_at_ms: 2, app: "Phantom" };
  const blast: SocialAccountWallet = { address: `0x${"0e".repeat(32)}`, kind: "embedded", linked_at_ms: 0 };

  async function unlinkLost(signing: SocialAccountWallet, adapter: () => Promise<WalletAdapter>, signBlast?: (address: string, message: Uint8Array) => Promise<string>) {
    t.mock.restoreAll();
    const requests: Record<string, unknown>[] = [];
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.push(body);
      if (input === "/api/social/me/wallets/challenge") {
        // The server answers with the wallet that signs, and names the one it unlinks in the message.
        return Response.json({ challenge_id: challengeId, address: signing.address, message: `Unlink ${String(body.address)}`, expires_at_ms: 9 }, { status: 201 });
      }
      return Response.json({ account_deleted: false, signed_out: false });
    });
    const owner: SocialMeAccount = { ...account, wallets: [blast, wallet, lost], signing_wallet: signing.address };
    let unlink!: ReturnType<typeof useUnlinkWallet>;
    function Probe() {
      unlink = useUnlinkWallet({
        account: owner,
        getTokenSource: () => async () => "viewer-token",
        refresh: () => undefined,
        privyViewer: signing.kind === "embedded",
        loadAdapter: adapter,
        ...(signBlast ? { signWithBlastWallet: signBlast } : {}),
      });
      return null;
    }
    await act(async () => {
      root.render(
        <SocialViewerProvider signedIn accountId={account.account_id} sessionIdentity={signing.kind === "embedded" ? "did:privy:x" : "wallet"}>
          <Probe key={signing.address} />
        </SocialViewerProvider>,
      );
    });
    await act(async () => { unlink.open(lost); });
    const opened = unlink.target;
    let result!: string | null;
    await act(async () => { result = await unlink.confirm(opened?.signer.app ? choiceOf(opened.signer.app) : undefined); });
    return { result, requests, opened };
  }

  // A wallet session: its own Slush wallet signs, not the lost Phantom wallet.
  const connected: string[] = [];
  const bySlush = await unlinkLost(wallet, async () => ({
    connect: async (choice) => { connected.push(choice.name); return { address: wallet.address, sign: async () => "slush-sig" }; },
  }));
  assert.deepEqual(bySlush.opened?.signer, { address: wallet.address, blast: false, app: "Slush", name: "Slush", via: "session" });
  assert.equal(bySlush.result, null);
  assert.deepEqual(connected, ["Slush"]);
  assert.deepEqual(bySlush.requests, [
    { address: lost.address, purpose: "unlink", signer: "session" },
    { account_id: account.account_id, address: lost.address, confirm_account_deletion: false, challenge_id: challengeId, message: `Unlink ${lost.address}`, signature: "slush-sig", signer: "session" },
  ]);

  // An X or Google sign-in: its Blast wallet signs the server's message, with no wallet app.
  const signedBy: string[] = [];
  const byBlast = await unlinkLost(blast, noWallet, async (address, message) => {
    signedBy.push(`${address}:${new TextDecoder().decode(message)}`);
    return "blast-sig";
  });
  assert.equal(byBlast.opened?.signer.blast, true);
  assert.equal(byBlast.result, null);
  assert.deepEqual(signedBy, [`${blast.address}:Unlink ${lost.address}`]);
  assert.equal(byBlast.requests[1]?.signature, "blast-sig");
  assert.equal(byBlast.requests[1]?.signer, "session");

  // The Blast wallet cannot sign here: nothing is sent.
  const failed = await unlinkLost(blast, noWallet, async () => { throw new Error("Privy is not configured."); });
  assert.ok(failed.result?.startsWith(UNLINK_MESSAGES.blastWallet), failed.result ?? "null");
  assert.equal(failed.requests.length, 1, "only the challenge");
});

test("only a session on the main wallet signs: another session is sent to it; an older server keeps the old flow", () => {
  const blast: SocialAccountWallet = { address: `0x${"0e".repeat(32)}`, kind: "embedded", linked_at_ms: 0 };
  const withBlast = { ...account, wallets: [blast, wallet] };
  assert.deepEqual(unlinkNeedsMain({ ...withBlast, main_wallet: blast.address, signing_wallet: null }), { main: blast.address, blast: true });
  assert.deepEqual(unlinkNeedsMain({ ...account, main_wallet: wallet.address, signing_wallet: null }), { main: wallet.address, blast: false });
  assert.equal(unlinkNeedsMain({ ...account, main_wallet: null, signing_wallet: null }), null, "no main wallet: the unlinked wallet signs");
  assert.equal(unlinkNeedsMain({ ...withBlast, main_wallet: blast.address, signing_wallet: blast.address }), null);
  assert.equal(unlinkNeedsMain(account), null, "a server without the rule names no signing wallet");
});
