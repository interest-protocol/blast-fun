"use client";

import { useContext } from "react";
import { profileCallsignOf } from "#web/components/blast-ui/nav.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "./SignInGate";
import { accountSwitchPending } from "./account-selection";
import { linkedWalletScope, mePresalesQuery, portfolioPnlQuery, walletPnlQuery } from "./profile/profile-queries";
import { SocialAccountContext } from "./use-social-account";

const noToken = async () => null;

/** Warm positions on menu open. Start private PnL only when navigating to our own profile. */
export function useWarmProfile() {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const session = useContext(SocialAccountContext);
  return (pathname?: string) => {
    if (pathname !== undefined && profileCallsignOf(pathname) !== viewer.callsign) return;
    if (!viewer.signedIn || !viewer.callsign || viewer.sessionPending || viewer.signingOut || accountSwitchPending()) return;
    const token = viewer.getAccessToken ?? noToken;
    void client.prefetchQuery(mePresalesQuery(token, true));
    if (pathname === undefined || session?.status !== "ready" || session.account?.callsign !== viewer.callsign) return;
    // Warm the same record as the destination. With multiple wallets, leave
    // the selected-wallet read to Profile after it verifies the signer.
    const wallets = session.account.wallets;
    const single = wallets.length === 1 ? wallets[0] : undefined;
    if (single) void client.prefetchQuery(walletPnlQuery(token, single.address));
    else if (wallets.length) void client.prefetchQuery(portfolioPnlQuery(token, linkedWalletScope(wallets)));
  };
}
