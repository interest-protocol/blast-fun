"use client";

import { useRef, useState } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope } from "#web/components/social/SignInGate.tsx";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";

import { LINK_MESSAGES, WalletNotInstalledError, isRejection, type WalletAdapter } from "./link-wallet-flow";
import { requestWalletChallenge, unlinkWallet } from "./settings-client";
import { LINK_WALLET_BUTTON_ID, UNLINK_FAILED, shortWallet } from "./settings-model";

export const UNLINK_MESSAGES = {
  cancelled: "Signing was cancelled. Nothing was unlinked.",
  otherWallet: (address: string) => `Switch Slush to ${shortWallet(address)}, then try again. Nothing was unlinked.`,
  invalid: "That signature didn't match the wallet. Nothing was unlinked. Try again.",
} as const;

type Signed = Readonly<{ status: "signed"; challengeId: string; message: string; signature: string }> | Readonly<{ status: "failed"; message: string }>;

function walletFailure(error: unknown): Signed {
  if (error instanceof WalletNotInstalledError) {
    return { status: "failed", message: diagnosticMessage(LINK_MESSAGES.notInstalled(error.walletName), { code: "request_failed" }) };
  }
  if (isRejection(error)) return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.cancelled, { code: "wallet_rejected" }) };
  return { status: "failed", message: diagnosticMessage(UNLINK_FAILED, { code: "request_failed" }) };
}

/** Asks Slush, on the wallet being unlinked, to sign the server's unlink message. Never throws. */
async function signUnlink(adapter: WalletAdapter, source: TokenSource, address: string): Promise<Signed> {
  try {
    const connected = await adapter.connect("Slush");
    if (connected.address.toLowerCase() !== address.toLowerCase()) {
      return { status: "failed", message: diagnosticMessage(UNLINK_MESSAGES.otherWallet(address), { code: "request_failed" }) };
    }
    const challenge = await requestWalletChallenge({ getAccessToken: source }, address, "unlink");
    if (challenge.status !== "ok") return { status: "failed", message: diagnosticMessage(UNLINK_FAILED, challenge) };
    const signature = await connected.sign(new TextEncoder().encode(challenge.body.message));
    return { status: "signed", challengeId: challenge.body.challenge_id, message: challenge.body.message, signature };
  } catch (error) {
    return walletFailure(error);
  } finally {
    await adapter.release?.().catch(() => undefined);
  }
}

type UnlinkTarget = Readonly<{ accountId: string; address: string; callsign: string; deleteAccount: boolean }>;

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
      callsign: account.callsign,
      deleteAccount: account.wallets.length === 1 && !(account.x_or_google_sign_in ?? privyViewer),
    });
  }

  function close() {
    setTarget(null);
    if (unlinked.current) {
      unlinked.current = false;
      document.getElementById(LINK_WALLET_BUTTON_ID)?.focus({ preventScroll: true });
    }
  }

  async function confirm(): Promise<string | null> {
    const source = getTokenSource();
    if (!source || !target || target.accountId !== account?.account_id) {
      return diagnosticMessage("Your session ended. Sign in again.", { code: "unauthorized" });
    }
    const sameViewer = captureViewer();
    const signed = await loadAdapter().then(
      (adapter) => signUnlink(adapter, source, target.address),
      (error: unknown) => walletFailure(error),
    );
    if (!sameViewer()) return null;
    if (signed.status !== "signed") return signed.message;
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
      if (result.code === "wallet_unlink_changed") {
        refresh();
        toast(diagnosticMessage("Your wallet list changed. Review it before trying again.", result), { tone: "error" });
        return null;
      }
      return diagnosticMessage(result.code === "invalid_signature" ? UNLINK_MESSAGES.invalid : UNLINK_FAILED, result);
    }
    unlinked.current = true;
    if (result.body.signed_out) {
      try {
        await signOut?.();
      } catch (error) {
        refresh();
        toast(publicErrorMessage(error, "Sign-out did not finish. Use Log out before linking Slush to another account."), { tone: "error" });
      }
    } else {
      refresh();
      void invalidateAfter(client, { kind: "balances" });
    }
    toast(result.body.account_deleted
      ? "Blast account deleted. Sign in to your other account to link Slush."
      : "Slush unlinked. You can now link it to another Blast account.");
    return null;
  }

  return { target, open, close, confirm };
}
