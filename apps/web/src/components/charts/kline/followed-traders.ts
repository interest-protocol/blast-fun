import { useContext, useMemo } from "react";
import { useFollowingWallets } from "#web/components/social/buy-alerts/following-wallets.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";

const NOBODY: ReadonlySet<string> = new Set();

/** The wallets and callsigns of the people the viewer follows, in lower case; nobody for a visitor or while `enabled` is false. */
export function useFollowedTraders(enabled: boolean): ReadonlySet<string> {
  const { signedIn, sessionPending, getAccessToken } = useSocialViewer();
  const accountId = useContext(SocialAccountContext)?.account?.account_id ?? null;
  const reading = enabled && signedIn && !sessionPending && accountId !== null;
  const { data, isError } = useFollowingWallets(accountId, getAccessToken, reading);
  // A read that gave up names nobody: someone unfollowed or gone private must not keep a mark.
  const follows = reading && !isError ? data : undefined;
  return useMemo(() => follows ? new Set([...follows.wallets, ...(follows.people ?? []).flatMap(({ wallet, actor }) => [wallet, actor.callsign])]
    .map((name) => name.toLowerCase())) : NOBODY, [follows]);
}
