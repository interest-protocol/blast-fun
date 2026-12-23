"use client";

import { useRef, useState } from "react";

import { forgetToastForReload, keepToastForReload, reloadToastStorage } from "#web/components/blast-ui/reload-toast.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope, type LeaveWallet } from "#web/components/social/SignInGate.tsx";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { forgetAnswer } from "#web/lib/query/client.ts";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { isWalletRejection } from "#web/lib/sui-signing.ts";
import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";
import type { SocialWalletUnlinkSigner } from "@blast/core/web/contracts/wallets.ts";

import { LINK_MESSAGES, WalletNotInstalledError, type LinkWalletChoice, type WalletAdapter } from "./link-wallet-flow";
import { requestWalletChallenge, unlinkWallet } from "./settings-client";
import { LINK_WALLET_BUTTON_ID, UNLINK_FAILED, shortWallet, walletName } from "./settings-model";
import { walletApp } from "./wallet-app";

export const UNLINK_MESSAGES = {
  cancelled: "Signing was cancelled. Nothing was unlinked.",
  otherWallet: (app: string, address: string) => `Switch ${app} to ${shortWallet(address)}, then try again. Nothing was unlinked.`,
  invalid: "That signature didn't match or has expired. Nothing was unlinked. Try again.",
  limited: (seconds: number | null) =>
    seconds ? `Too many tries. Try again in ${Math.ceil(seconds / 60)} min. Nothing was unlinked.` : "Too many tries. Try again later. Nothing was unlinked.",
  changed: "Your wallet list changed. Review it before trying again.",
  session: "Your session ended. Sign in again.",
  noApp: "Pick the wallet app that holds this address, then try again. Nothing was unlinked.",
  blastWallet: "Your Blast wallet couldn't sign here. Sign in again, then try again. Nothing was unlinked.",
} as const;

type Signed =
  | Readonly<{ status: "signed"; challengeId: string; message: string; signature: string }>
  | Readonly<{ status: "cancelled" }>
  | Readonly<{ status: "failed"; message: string }>
  | Readonly<{ status: "changed"; message: string }>;

type Refusal = Exclude<Awaited<ReturnType<typeof requestWalletChallenge>> | Awaited<ReturnType<typeof unlinkWallet>>, { status: "ok" }>;

/** One reading of a refused challenge or unlink, so both steps tell the trader the same thing. */
function refusal(result: Refusal): Exclude<Signed, { status: "signed" | "cancelled" }> {
  if (result.status !== "refused") return { status: "failed", message: diagnosticMessage(UNLINK_FAILED, result) };
  switch (result.code) {
    case "wallet_unlink_changed":
      return { status: "changed", message: diagnosticMessage(UNLINK_MESSAGES.changed, result) };
    case "rate_limited":
      return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.limited(result.retryAfterSeconds), result) };
    case "unauthorized":
      return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.session, result) };
    case "invalid_signature":
      return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.invalid, result) };
    default:
      return { status: "failed", message: diagnosticMessage(UNLINK_FAILED, result) };
  }
}

function walletFailure(error: unknown): Signed {
  if (error instanceof WalletNotInstalledError) {
    return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.notInstalled(error.walletName), { code: "request_failed" }) };
  }
  if (isWalletRejection(error)) return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.cancelled, { code: "wallet_rejected" }) };
  return { status: "failed", message: diagnosticMessage(UNLINK_FAILED, { code: "request_failed" }) };
}

const sameAddress = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** Asks for the unlink message that `signer` signs; a server that names another signer means the wallets changed. */
async function unlinkChallenge(source: TokenSource, target: UnlinkTarget): Promise<Signed | Readonly<{ status: "issued"; challengeId: string; message: string }>> {
  const challenge = await requestWalletChallenge({ getAccessToken: source }, target.address, "unlink", target.signer.via);
  if (challenge.status !== "ok") return refusal(challenge);
  if (!sameAddress(challenge.body.address, target.signer.address)) return { status: "changed", message: diagnosticMessage(UNLINK_MESSAGES.changed, { code: "wallet_unlink_changed" }) };
  return { status: "issued", challengeId: challenge.body.challenge_id, message: challenge.body.message };
}

/**
 * Asks the `choice` wallet, on the signing wallet (the signed-in one, or the wallet being unlinked on an older
 * server), to sign the server's unlink message. Never throws. A dismissed `attempt` starts no further wallet prompt
 * or request, and leaves the shared connection to whoever holds it now.
 */
async function signUnlink(adapter: WalletAdapter, source: TokenSource, target: UnlinkTarget, choice: LinkWalletChoice, attempt?: UnlinkAttempt): Promise<Signed> {
  const { address } = target.signer;
  try {
    const connected = await adapter.connect(choice);
    if (attempt?.cancelled) return { status: "cancelled" };
    if (!sameAddress(connected.address, address)) {
      return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.otherWallet(choice.name, address), { code: "request_failed" }) };
    }
    const challenge = await unlinkChallenge(source, target);
    if (challenge.status !== "issued") return challenge;
    if (attempt?.cancelled) return { status: "cancelled" };
    const signature = await connected.sign(new TextEncoder().encode(challenge.message));
    return { status: "signed", challengeId: challenge.challengeId, message: challenge.message, signature };
  } catch (error) {
    return walletFailure(error);
  } finally {
    if (!attempt?.cancelled) await adapter.release?.().catch(() => undefined);
  }
}

/** Signs the unlink message with the account's Blast wallet (an X or Google sign-in). No wallet prompt. Never throws. */
async function signUnlinkWithBlast(sign: SignWithBlastWallet, source: TokenSource, target: UnlinkTarget, attempt?: UnlinkAttempt): Promise<Signed> {
  try {
    const challenge = await unlinkChallenge(source, target);
    if (challenge.status !== "issued") return challenge;
    if (attempt?.cancelled) return { status: "cancelled" };
    const signature = await sign(target.signer.address, new TextEncoder().encode(challenge.message));
    return { status: "signed", challengeId: challenge.challengeId, message: challenge.message, signature };
  } catch (error) {
    if (isWalletRejection(error)) return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.cancelled, { code: "wallet_rejected" }) };
    return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.blastWallet, { code: "request_failed" }) };
  }
}

/** Signs `message` with the account's Blast wallet at `address`, through the Privy sign-in. */
export type SignWithBlastWallet = (address: string, message: Uint8Array) => Promise<string>;

/**
 * One press of Unlink. Dismissing the sheet while the wallet signs cancels it, so a signature that lands later
 * sends nothing; once the DELETE is sent (`sending`) the sheet stays until it answers.
 */
export type UnlinkAttempt = { cancelled: boolean; sending: boolean; onSend?(): void };

/**
 * The wallet that signs the unlink: the session's signing wallet (`me`'s `signing_wallet`: the account's main wallet,
 * when this tab signed in with it, or the Blast wallet for an X or Google sign-in), which already proved it belongs to
 * the account; on a server that does not name one, the wallet being unlinked.
 */
export type UnlinkSigner = Readonly<{
  address: string;
  /** The Blast wallet signs through the Privy sign-in, with no wallet app or prompt. */
  blast: boolean;
  /** The wallet app that holds it, the connector's key; null when unknown. */
  app: string | null;
  /** What Settings calls it ("Slush", "Blast wallet", "External wallet"). */
  name: string;
  /** `session` when the signing wallet signs; left out when the wallet being unlinked signs. */
  via?: SocialWalletUnlinkSigner;
}>;

/**
 * This session cannot unlink: the server says only the account's main wallet signs (`main_wallet`), and this
 * session did not sign in with it (`signing_wallet` is null). `main` is that wallet when the account lists it.
 */
export type UnlinkNeedsMain = Readonly<{ main: string | null; blast: boolean }>;

type UnlinkTarget = Readonly<{
  accountId: string;
  address: string;
  /** The wallet app that holds the address, the connector's key; null when neither the server nor this browser knows it. */
  app: string | null;
  callsign: string;
  /** The server said this account has no X or Google sign-in, so the unlink surely closes it. */
  closesAccount: boolean;
  deleteAccount: boolean;
  name: string;
  /** Set when this session cannot sign the unlink: the sheet says to sign in with the main wallet instead. */
  needsMain: UnlinkNeedsMain | null;
  signer: UnlinkSigner;
}>;

type Options = Readonly<{
  account: SocialMeAccount | null;
  getTokenSource(): TokenSource | undefined;
  refresh(): void;
  /** Leaves this tab's wallet session after the server ended it (the viewer's `leaveWallet`); never a full sign-out. */
  leaveWallet?: LeaveWallet;
  /**
   * The account on screen is signed in with Privy (X, Google), so unlinking can never close it. Used only when `me`
   * comes from a server that does not yet say `x_or_google_sign_in`: then a wallet session confirms the close for
   * its only wallet, and the server still closes the account only when that wallet was its last way in.
   */
  privyViewer: boolean;
  /** Loads the wallet connector on demand, so the settings page does not ship it up front. */
  loadAdapter(): Promise<WalletAdapter>;
  /** Signs with the account's Blast wallet, when the signing wallet is that one. */
  signWithBlastWallet?: SignWithBlastWallet;
}>;

/** Who signs `wallet`'s unlink for `account`: its signing wallet when the server names one, else the wallet itself. */
export function unlinkSigner(account: SocialMeAccount, wallet: SocialAccountWallet): UnlinkSigner {
  const signing = account.signing_wallet ? account.wallets.find((row) => row.address === account.signing_wallet) : undefined;
  const row = signing ?? wallet;
  const app = row.kind === "embedded" ? null : walletApp(row);
  return {
    address: row.address,
    blast: row.kind === "embedded",
    app,
    name: walletName({ kind: row.kind, app: app ?? undefined }),
    ...(signing ? { via: "session" as const } : {}),
  };
}

/**
 * Whether only another sign-in can unlink for `account`: null when this session signs, when the server predates the
 * rule, or when the account has no main wallet (then the wallet being unlinked signs, as before).
 */
export function unlinkNeedsMain(account: SocialMeAccount): UnlinkNeedsMain | null {
  if (account.signing_wallet !== null || !account.main_wallet) return null;
  const main = account.main_wallet ? account.wallets.find((row) => row.address === account.main_wallet) : undefined;
  return { main: main?.address ?? null, blast: main?.kind === "embedded" };
}

const noBlastWallet: SignWithBlastWallet = async () => { throw new Error("No Blast wallet signer here."); };

export function useUnlinkWallet({ account, getTokenSource, refresh, leaveWallet, privyViewer, loadAdapter, signWithBlastWallet = noBlastWallet }: Options) {
  const client = useAppQueryClient();
  const toast = useToast();
  const captureViewer = useCaptureViewerScope();
  const [target, setTarget] = useState<UnlinkTarget | null>(null);
  const unlinked = useRef(false);

  function open(wallet: SocialAccountWallet) {
    if (!account) return;
    const onlyWallet = account.wallets.length === 1;
    const app = walletApp(wallet);
    setTarget({
      accountId: account.account_id,
      address: wallet.address,
      app,
      callsign: account.callsign,
      closesAccount: onlyWallet && account.x_or_google_sign_in === false,
      deleteAccount: onlyWallet && !(account.x_or_google_sign_in ?? privyViewer),
      name: walletName({ kind: wallet.kind, app: app ?? undefined }),
      needsMain: unlinkNeedsMain(account),
      signer: unlinkSigner(account, wallet),
    });
  }

  function close() {
    setTarget(null);
    if (unlinked.current) {
      unlinked.current = false;
      document.getElementById(LINK_WALLET_BUTTON_ID)?.focus({ preventScroll: true });
    }
  }

  /** The list on screen is stale: reload it and say so, leaving the sheet to close. */
  function listChanged(message: string): null {
    refresh();
    toast(message, { tone: "error" });
    return null;
  }

  /** No wallet to sign with: the known app is not in this browser, or the link never recorded one. */
  function missingWallet(app: string | null): string {
    const message = app ? LINK_MESSAGES.notInstalled(app) : UNLINK_MESSAGES.noApp;
    return diagnosticMessage(message, { code: "request_failed" });
  }

  /** The Blast wallet signs through the sign-in; any other signer through `picked`, the app that holds it. */
  function sign(source: TokenSource, target: UnlinkTarget, picked: LinkWalletChoice | undefined, attempt?: UnlinkAttempt): Promise<Signed> {
    if (target.signer.blast || !picked) return signUnlinkWithBlast(signWithBlastWallet, source, target, attempt);
    return loadAdapter().then(
      (adapter) => (attempt?.cancelled ? { status: "cancelled" as const } : signUnlink(adapter, source, target, picked, attempt)),
      (error: unknown) => walletFailure(error),
    );
  }

  /**
   * Signs with the Blast wallet, or with `picked`: the wallet the trader chose, or the browser's wallet matching the
   * signer's known app; none means it is not installed.
   */
  async function confirm(picked?: LinkWalletChoice, attempt?: UnlinkAttempt): Promise<string | null> {
    const source = getTokenSource();
    if (!source || !target || target.accountId !== account?.account_id) {
      return diagnosticMessage(UNLINK_MESSAGES.session, { code: "unauthorized" });
    }
    if (!target.signer.blast && !picked) return missingWallet(target.signer.app);
    const name = unlinkedName(target, picked);
    const sameViewer = captureViewer();
    const signed = await sign(source, target, picked, attempt);
    if (!sameViewer() || attempt?.cancelled || signed.status === "cancelled") return null;
    if (signed.status === "changed") return listChanged(signed.message);
    if (signed.status !== "signed") return signed.message;
    if (attempt) {
      attempt.sending = true;
      attempt.onSend?.();
    }
    const result = await unlinkWallet({ getAccessToken: source }, {
      account_id: target.accountId,
      address: target.address,
      confirm_account_deletion: target.deleteAccount,
      challenge_id: signed.challengeId,
      message: signed.message,
      signature: signed.signature,
      ...signedBy(target.signer),
    });
    if (!sameViewer()) return null;
    if (result.status !== "ok") {
      const refused = refusal(result);
      return refused.status === "changed" ? listChanged(refused.message) : refused.message;
    }
    unlinked.current = true;
    if (!result.body.signed_out || !leaveWallet) {
      refresh();
      // The wallets together no longer include this one: neither their old total nor a read already out may outlive it.
      const together = queryKeys.me.portfolioRead(undefined, false);
      await client.cancelQueries({ queryKey: together, exact: true });
      forgetAnswer(client, together);
      void invalidateAfter(client, { kind: "balances" });
      toast(unlinkedLine(name, result.body, true));
      return null;
    }
    // Leaving reloads the tab: the line waits in this tab's storage for the page it reloads into. With storage
    // blocked it is lost in the reload, and the page itself shows where the trader landed.
    const storage = reloadToastStorage();
    try {
      await leaveWallet((landsSignedIn) => keepToastForReload(storage, unlinkedLine(name, result.body, landsSignedIn)));
    } catch (error) {
      // Still signed in here: no line says the wallet is free until the trader logs out.
      forgetToastForReload(storage);
      refresh();
      toast(publicErrorMessage(error, "Sign-out did not finish. Use Log out before linking this wallet to another account."), { tone: "error" });
      toast(result.body.account_deleted ? "Blast account closed." : `${name} unlinked.`);
    }
    return null;
  }

  return { target, open, close, confirm };
}

/** The DELETE's `signer`: the one the challenge was asked with. */
function signedBy(signer: UnlinkSigner): Readonly<{ signer?: SocialWalletUnlinkSigner }> {
  return signer.via ? { signer: signer.via } : {};
}

/** The removed wallet's name; only when it signs itself with an app it never recorded does the pick name it. */
function unlinkedName(target: UnlinkTarget, picked: LinkWalletChoice | undefined): string {
  return target.app || target.signer.via || !picked ? target.name : picked.name;
}

function unlinkedLine(name: string, result: Readonly<{ account_deleted: boolean; signed_out: boolean }>, landsSignedIn: boolean): string {
  if (result.account_deleted) return `Blast account closed. ${name} is free to link to another account.`;
  if (result.signed_out) return landsSignedIn ? `${name} unlinked.` : `${name} unlinked. Sign in to keep trading.`;
  return `${name} unlinked. You can now link it to another Blast account.`;
}
