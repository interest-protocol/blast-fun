"use client";

import { profileCallsignOf } from "#web/components/blast-ui/nav.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "./SignInGate";
import { accountSwitchPending } from "./account-selection";
import { mePresalesQuery, profilePnlQuery } from "./queries";

const noToken = async () => null;

/** Warm positions on menu open. Start private PnL only when navigating to our own profile. */
export function useWarmProfile() {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  return (pathname?: string) => {
    if (pathname !== undefined && profileCallsignOf(pathname) !== viewer.callsign) return;
    if (!viewer.signedIn || !viewer.callsign || viewer.sessionPending || viewer.signingOut || accountSwitchPending()) return;
    const token = viewer.getAccessToken ?? noToken;
    void client.prefetchQuery(mePresalesQuery(token, true));
    if (pathname !== undefined) void client.prefetchQuery(profilePnlQuery(token, viewer.callsign, true));
  };
}
