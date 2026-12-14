"use client";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "./SignInGate";
import { accountSwitchPending } from "./account-selection";
import { mePresalesQuery } from "./queries";

const noToken = async () => null;

/** Next prefetches the public page. Start the owner's Created tab and sidebar together on menu open. */
export function useWarmProfile() {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  return () => {
    if (!viewer.signedIn || !viewer.callsign || viewer.sessionPending || viewer.signingOut || accountSwitchPending()) return;
    void client.prefetchQuery(mePresalesQuery(viewer.getAccessToken ?? noToken, true));
  };
}
