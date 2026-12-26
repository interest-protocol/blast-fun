"use client";

import { useEffect, useRef } from "react";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { accountSwitchSignal } from "../account-selection.ts";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { useLinkWalletSession } from "./LinkWalletSheet";
import { runWalletLink, type LinkOutcome, type LinkWalletChoice } from "./link-wallet-flow";
import { TOASTS } from "./settings-model";
import { loadLinkWalletDappKit, useLinkWallets } from "./use-link-wallets";

/** The header and Settings both link to the current account, never start a second login. */
export function useWalletLink() {
  const viewer = useSocialViewer();
  const { account, refresh } = useSocialAccount();
  const toast = useToast();
  const scope = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    const switching = accountSwitchSignal;
    const abort = () => controller.abort();
    switching.addEventListener("abort", abort, { once: true });
    return () => {
      switching.removeEventListener("abort", abort);
      abort();
    };
  }, [account?.account_id, viewer.sessionIdentity]);
  const link = useLinkWalletSession();
  useShellAction("openWalletLink", () => {
    if (account && viewer.signedIn && !viewer.signingOut && !viewer.sessionPending) link.open();
  });
  const linkWallets = useLinkWallets(link.session !== null);

  const pickWallet = async (choice: LinkWalletChoice): Promise<LinkOutcome> => {
    const source = viewer.getAccessToken;
    if (!source || !scope.current) return { status: "failed", message: diagnosticMessage("Your session ended. Sign in again, then link the wallet.", { code: "unauthorized" }) };
    const signal = scope.current.signal;
    const { dappKitWalletAdapter } = await loadLinkWalletDappKit();
    return runWalletLink({ choice, adapter: dappKitWalletAdapter, getAccessToken: source, signal });
  };

  if (!account || link.session === null) return null;
  return {
    session: link.session,
    onClose: () => link.closed(link.session),
    onLinked: (outcome: Extract<LinkOutcome, { status: "linked" }>) => {
      toast(TOASTS.linked(outcome.name));
      refresh();
    },
    onPick: pickWallet,
    onRetry: linkWallets.retry,
    wallets: linkWallets.wallets,
  };
}
