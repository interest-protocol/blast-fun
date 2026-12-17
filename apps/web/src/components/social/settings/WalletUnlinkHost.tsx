"use client";

import { startPrivy, usePrivySession } from "#web/components/auth/privy-session.ts";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { viewerSession } from "../viewer-session";
import { matchLinkedWallet } from "./link-wallet-flow";
import { MainWalletOnlySheet, UnlinkWalletSheet } from "./UnlinkWalletSheet";
import { loadLinkWalletDappKit, useLinkWallets } from "./use-link-wallets";
import { UNLINK_MESSAGES, useUnlinkWallet, type SignWithBlastWallet } from "./use-unlink-wallet";

/** Signs with the X or Google sign-in's Blast wallet through Privy, loading its signer only when it signs. */
function blastWalletSigner(load: ReturnType<typeof usePrivySession>["load"]): SignWithBlastWallet {
  return async (address, message) => {
    const [runtime, { findEmbeddedSuiWallet, privySuiSigner }] = await Promise.all([
      startPrivy(load),
      import("#web/components/mission-control/privy-sui-wallet.ts"),
    ]);
    const wallet = findEmbeddedSuiWallet(runtime.user, address);
    if (!wallet) throw new Error("This sign-in does not hold that Blast wallet.");
    return (await privySuiSigner(wallet, runtime.signRawHash).signPersonalMessage(message)).signature;
  };
}

/** Settings and switch failures open the same confirmation. Resolve the address again on the current account. */
export function WalletUnlinkHost() {
  const viewer = useSocialViewer();
  const { account, refresh } = useSocialAccount();
  const toast = useToast();
  const privy = usePrivySession();
  const unlink = useUnlinkWallet({
    account,
    getTokenSource: () => viewer.getAccessToken,
    refresh,
    leaveWallet: viewer.leaveWallet,
    privyViewer: viewerSession(viewer) !== "wallet",
    loadAdapter: () => loadLinkWalletDappKit().then((kit) => kit.dappKitWalletAdapter),
    signWithBlastWallet: blastWalletSigner(privy.load),
  });
  // The Blast wallet signs through the sign-in, and a session that cannot sign signs nothing: no wallet app to find.
  const { wallets, retry } = useLinkWallets(unlink.target !== null && !unlink.target.needsMain && !unlink.target.signer.blast);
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
  const { needsMain, signer } = unlink.target;
  if (needsMain) return <MainWalletOnlySheet {...needsMain} address={unlink.target.address} name={unlink.target.name} onClose={unlink.close} />;
  const known = signer.app && Array.isArray(wallets) ? matchLinkedWallet(wallets, signer.app) : undefined;
  return <UnlinkWalletSheet {...unlink.target} known={known} onClose={unlink.close} onConfirm={unlink.confirm} onRetry={retry} wallets={wallets} />;
}
