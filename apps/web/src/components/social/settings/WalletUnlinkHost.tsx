"use client";

import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { viewerSession } from "../viewer-session";
import { matchLinkedWallet } from "./link-wallet-flow";
import { UnlinkWalletSheet } from "./UnlinkWalletSheet";
import { loadLinkWalletDappKit, useLinkWallets } from "./use-link-wallets";
import { UNLINK_MESSAGES, useUnlinkWallet } from "./use-unlink-wallet";

/** Settings and switch failures open the same confirmation. Resolve the address again on the current account. */
export function WalletUnlinkHost() {
  const viewer = useSocialViewer();
  const { account, refresh } = useSocialAccount();
  const toast = useToast();
  const unlink = useUnlinkWallet({
    account,
    getTokenSource: () => viewer.getAccessToken,
    refresh,
    leaveWallet: viewer.leaveWallet,
    privyViewer: viewerSession(viewer) !== "wallet",
    loadAdapter: () => loadLinkWalletDappKit().then((kit) => kit.dappKitWalletAdapter),
  });
  const { wallets, retry } = useLinkWallets(unlink.target !== null);
  useShellAction("openWalletUnlink", (address) => {
    if (unlink.target) return;
    const wallet = account?.wallets.find((row) => row.address === address && row.kind !== "embedded");
    if (!viewer.signedIn || viewer.sessionPending || viewer.signingOut || !wallet) {
      toast(UNLINK_MESSAGES.changed, { tone: "error" });
      return;
    }
    unlink.open(wallet);
  });

  if (!unlink.target) return null;
  const known = unlink.target.app && Array.isArray(wallets) ? matchLinkedWallet(wallets, unlink.target.app) : undefined;
  return <UnlinkWalletSheet {...unlink.target} known={known} onClose={unlink.close} onConfirm={unlink.confirm} onRetry={retry} wallets={wallets} />;
}
