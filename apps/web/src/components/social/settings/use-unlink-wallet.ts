"use client";

import { useRef, useState } from "react";

import { forgetToastForReload, keepToastForReload, reloadToastStorage } from "#web/components/blast-ui/reload-toast.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope, type LeaveWallet } from "#web/components/social/SignInGate.tsx";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialAccountWallet, SocialMeAccount } from "@blast/core/web/contracts/me.ts";

import { unlinkWallet } from "./settings-client";
import { LINK_WALLET_BUTTON_ID, UNLINK_FAILED, walletName } from "./settings-model";

type UnlinkTarget = Readonly<{
  accountId: string;
  address: string;
  callsign: string;
  /** The server said this account has no X or Google sign-in, so the unlink surely closes it. */
  closesAccount: boolean;
  deleteAccount: boolean;
  name: string;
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
}>;

export function useUnlinkWallet({ account, getTokenSource, refresh, leaveWallet, privyViewer }: Options) {
  const client = useAppQueryClient();
  const toast = useToast();
  const captureViewer = useCaptureViewerScope();
  const [target, setTarget] = useState<UnlinkTarget | null>(null);
  const unlinked = useRef(false);

  function open(wallet: SocialAccountWallet) {
    if (!account) return;
    const onlyWallet = account.wallets.length === 1;
    setTarget({
      accountId: account.account_id,
      address: wallet.address,
      callsign: account.callsign,
      closesAccount: onlyWallet && account.x_or_google_sign_in === false,
      deleteAccount: onlyWallet && !(account.x_or_google_sign_in ?? privyViewer),
      name: walletName(wallet.kind),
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
    const result = await unlinkWallet({ getAccessToken: source }, {
      account_id: target.accountId,
      address: target.address,
      confirm_account_deletion: target.deleteAccount,
    });
    if (!sameViewer()) return null;
    if (result.status !== "ok") {
      if (result.code === "wallet_unlink_changed") {
        refresh();
        toast(diagnosticMessage("Your wallet list changed. Review it before trying again.", result), { tone: "error" });
        return null;
      }
      return diagnosticMessage(UNLINK_FAILED, result);
    }
    unlinked.current = true;
    if (!result.body.signed_out || !leaveWallet) {
      refresh();
      void invalidateAfter(client, { kind: "balances" });
      toast(unlinkedLine(target.name, result.body, true));
      return null;
    }
    // Leaving reloads the tab: the line waits in this tab's storage for the page it reloads into. With storage
    // blocked it is lost in the reload, and the page itself shows where the trader landed.
    const storage = reloadToastStorage();
    try {
      await leaveWallet((landsSignedIn) => keepToastForReload(storage, unlinkedLine(target.name, result.body, landsSignedIn)));
    } catch (error) {
      // Still signed in here: no line says the wallet is free until the trader logs out.
      forgetToastForReload(storage);
      refresh();
      toast(publicErrorMessage(error, "Sign-out did not finish. Use Log out before linking this wallet to another account."), { tone: "error" });
      toast(result.body.account_deleted ? "Blast account closed." : `${target.name} unlinked.`);
    }
    return null;
  }

  return { target, open, close, confirm };
}

function unlinkedLine(name: string, result: Readonly<{ account_deleted: boolean; signed_out: boolean }>, landsSignedIn: boolean): string {
  if (result.account_deleted) return `Blast account closed. ${name} is free to link to another account.`;
  if (result.signed_out) return landsSignedIn ? `${name} unlinked.` : `${name} unlinked. Sign in to keep trading.`;
  return `${name} unlinked. You can now link it to another Blast account.`;
}
