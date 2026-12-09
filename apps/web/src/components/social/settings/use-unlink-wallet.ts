"use client";

import { useRef, useState } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope } from "#web/components/social/SignInGate.tsx";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";

import { LINK_MESSAGES, WalletNotInstalledError, isRejection, joinWalletRun, type WalletAdapter } from "./link-wallet-flow";
import { requestWalletChallenge, unlinkWallet } from "./settings-client";
import { LINK_WALLET_BUTTON_ID, UNLINK_FAILED, shortWallet, walletName, walletNoun } from "./settings-model";

export const UNLINK_MESSAGES = {
  cancelled: "Signing was cancelled. Nothing was unlinked.",
  otherWallet: (app: string, address: string) => `Switch ${app} to ${shortWallet(address)}, then try again. Nothing was unlinked.`,
  invalid: "That signature didn't match the wallet. Nothing was unlinked. Try again.",
  limited: (seconds: number | null) =>
    seconds ? `Too many tries. Try again in ${Math.ceil(seconds / 60)} min. Nothing was unlinked.` : "Too many tries. Try again later. Nothing was unlinked.",
  changed: "Your wallet list changed. Review it before trying again.",
  noApp: "Pick the wallet app that holds this address, then try again. Nothing was unlinked.",
} as const;

type Signed =
  | Readonly<{ status: "signed"; challengeId: string; message: string; signature: string }>
  | Readonly<{ status: "failed"; message: string }>
  | Readonly<{ status: "changed"; message: string }>
  | Readonly<{ status: "cancelled" }>;

type Refusal = Exclude<Signed, { status: "signed" | "cancelled" }>;

/**
 * One press of Unlink. Dismissing the sheet while the wallet signs cancels it, so a signature that lands later sends
 * nothing; once the DELETE is sent (`sending`) the sheet stays until it answers.
 */
export type UnlinkAttempt = { cancelled: boolean; sending: boolean; onSend?(): void };

function challengeRefusal(result: Exclude<Awaited<ReturnType<typeof requestWalletChallenge>>, { status: "ok" }>): Refusal {
  if (result.status === "refused" && result.code === "wallet_unlink_changed") return { status: "changed", message: diagnosticMessage(UNLINK_MESSAGES.changed, result) };
  if (result.status === "refused" && result.code === "rate_limited") return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.limited(result.retryAfterSeconds), result) };
  return { status: "failed", message: diagnosticMessage(UNLINK_FAILED, result) };
}

function walletFailure(error: unknown): Refusal {
  if (error instanceof WalletNotInstalledError) {
    return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.notInstalled(error.walletName), { code: "request_failed" }) };
  }
  if (isRejection(error)) return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.cancelled, { code: "wallet_rejected" }) };
  return { status: "failed", message: diagnosticMessage(UNLINK_FAILED, { code: "request_failed" }) };
}

/**
 * Asks `app`, on the wallet being unlinked, to sign the server's unlink message. Never throws. A dismissed `attempt`
 * starts no further wallet prompt or request. It still releases the shared connection if it is the last run to finish
 * (`joinWalletRun`), so it never cuts off a link or unlink still going. A wallet prompt already open
 * when the trader dismisses stays open in the wallet; reopening the sheet may meet that wallet's own "request
 * pending" rejection until the trader closes it there.
 */
async function signUnlink(
  adapter: WalletAdapter,
  source: TokenSource,
  address: string,
  app: string,
  attempt: UnlinkAttempt | undefined,
): Promise<Signed> {
  const leave = await joinWalletRun(adapter);
  try {
    // Joining may have waited for a release, long enough for the trader to dismiss.
    if (attempt?.cancelled) return { status: "cancelled" };
    const connected = await adapter.connect(app, address);
    if (attempt?.cancelled) return { status: "cancelled" };
    if (connected.address.toLowerCase() !== address.toLowerCase()) {
      return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.otherWallet(app, address), { code: "request_failed" }) };
    }
    const challenge = await requestWalletChallenge({ getAccessToken: source }, address, "unlink");
    if (challenge.status !== "ok") return challengeRefusal(challenge);
    if (attempt?.cancelled) return { status: "cancelled" };
    const signature = await connected.sign(new TextEncoder().encode(challenge.body.message));
    return { status: "signed", challengeId: challenge.body.challenge_id, message: challenge.body.message, signature };
  } catch (error) {
    return walletFailure(error);
  } finally {
    await leave();
  }
}

type UnlinkTarget = Readonly<{
  accountId: string;
  address: string;
  /** The app recorded for the wallet, which signs; null when none was, so the trader picks it. */
  app: string | null;
  callsign: string;
  deleteAccount: boolean;
  /** What the sheet calls the wallet. */
  name: string;
}>;

/** The app that holds `wallet`, when known: the one it was linked with, or Slush for a Slush wallet. */
function knownApp(wallet: SocialAccountWallet): string | null {
  if (wallet.app) return wallet.app;
  return wallet.kind === "slush" ? "Slush" : null;
}

type Options = Readonly<{
  account: SocialMeAccount | null;
  getTokenSource(): TokenSource | undefined;
  refresh(): void;
  signOut?: () => Promise<void>;
  /**
   * The viewer signed in through Privy (X or Google), not a wallet session: the account keeps that sign-in,
   * so unlinking its last listed wallet closes nothing (the server decides the same). Used only when `me` does
   * not say `x_or_google_sign_in` (a server from before it).
   */
  privyViewer: boolean;
  /** Loads the wallet connector on demand, so the settings page does not ship it up front. */
  loadAdapter(): Promise<WalletAdapter>;
}>;

export function useUnlinkWallet({ account, getTokenSource, refresh, signOut, privyViewer, loadAdapter }: Options) {
  const client = useAppQueryClient();
  const toast = useToast();
  const captureViewer = useCaptureViewerScope();
  const [target, setTarget] = useState<UnlinkTarget | null>(null);
  const unlinked = useRef(false);

  function open(wallet: SocialAccountWallet) {
    if (!account) return;
    setTarget({
      accountId: account.account_id,
      address: wallet.address,
      app: knownApp(wallet),
      callsign: account.callsign,
      deleteAccount: account.wallets.length === 1 && !(account.x_or_google_sign_in ?? privyViewer),
      name: walletName(wallet),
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

  /** Signs with the known app, or with `picked`, the app the trader chose for a wallet with no known app. */
  async function confirm(picked?: string, attempt?: UnlinkAttempt): Promise<string | null> {
    const source = getTokenSource();
    if (!source || !target || target.accountId !== account?.account_id) {
      return diagnosticMessage("Your session ended. Sign in again.", { code: "unauthorized" });
    }
    const app = target.app ?? picked;
    if (!app) return diagnosticMessage(UNLINK_MESSAGES.noApp, { code: "request_failed" });
    const name = target.app ? target.name : app;
    const sameViewer = captureViewer();
    const signed = await loadAdapter().then(
      (adapter) => (attempt?.cancelled ? { status: "cancelled" as const } : signUnlink(adapter, source, target.address, app, attempt)),
      (error: unknown) => walletFailure(error),
    );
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
    });
    if (!sameViewer()) return null;
    if (result.status !== "ok") {
      if (result.code === "wallet_unlink_changed") return listChanged(diagnosticMessage(UNLINK_MESSAGES.changed, result));
      return diagnosticMessage(result.code === "invalid_signature" ? UNLINK_MESSAGES.invalid : UNLINK_FAILED, result);
    }
    await finish(result.body, name);
    return null;
  }

  /** After the server unlinked `name`: sign out or reload the list, then say what happened. */
  async function finish(body: Readonly<{ account_deleted: boolean; signed_out: boolean }>, name: string): Promise<void> {
    unlinked.current = true;
    if (body.signed_out) {
      try {
        await signOut?.();
      } catch (error) {
        refresh();
        toast(publicErrorMessage(error, `Sign-out did not finish. Use Log out before linking ${walletNoun(name)} to another account.`), { tone: "error" });
      }
    } else {
      refresh();
      void invalidateAfter(client, { kind: "balances" });
    }
    toast(body.account_deleted
      ? `Blast account deleted. Sign in to your other account to link ${walletNoun(name)}.`
      : `${walletNoun(name)} unlinked. You can now link it to another Blast account.`);
  }

  return { target, open, close, confirm };
}
